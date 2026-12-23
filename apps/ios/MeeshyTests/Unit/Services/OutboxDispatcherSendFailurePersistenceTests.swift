import XCTest
import GRDB
import MeeshySDK
@testable import Meeshy

@MainActor
final class OutboxDispatcherSendFailurePersistenceTests: XCTestCase {

    private let conversationId = "00000000000000000000d001"
    private let userId = "00000000000000000000d099"

    private struct Store {
        let pool: DatabaseQueue
        let persistence: MessagePersistenceActor

        func record(_ localId: String) async throws -> MessageRecord? {
            try await pool.read { db in try MessageRecord.fetchOne(db, key: localId) }
        }
    }

    override func tearDown() async throws {
        MessageSocketManager.shared.isConnected = false
        try await super.tearDown()
    }

    private func makeStore() throws -> Store {
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        return Store(pool: pool, persistence: MessagePersistenceActor(dbWriter: pool))
    }

    private func makeDispatcher(store: Store, service: MockMessageService) -> OutboxDispatcher {
        let persistence = store.persistence
        return OutboxDispatcher(messageService: service, persistence: { persistence })
    }

    private func failingService() -> MockMessageService {
        let service = MockMessageService()
        service.sendResult = .failure(URLError(.notConnectedToInternet))
        return service
    }

    private func outboxRecord(for item: OfflineQueueItem) -> OutboxRecord {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        return OutboxRecord(
            id: "ofq_\(item.clientMessageId)",
            kind: .sendMessage,
            conversationId: item.conversationId,
            clientMessageId: item.clientMessageId,
            payload: (try? encoder.encode(item)) ?? Data()
        )
    }

    private func makeViewModel(
        store: Store,
        service: MockMessageService,
        queue: FakeOfflineMessageQueue
    ) -> ConversationViewModel {
        let auth = MockAuthManager()
        auth.simulateLoggedIn(user: MeeshyUser(id: userId, username: "replay", displayName: "Replay"))
        MessageSocketManager.shared.isConnected = false
        let sut = ConversationViewModel(
            conversationId: conversationId,
            authManager: auth,
            messageService: service,
            conversationService: MockConversationService(),
            reactionService: MockReactionService(),
            reportService: MockReportService(),
            messageSocket: MockMessageSocket(),
            dependencies: ConversationDependencies(persistence: store.persistence),
            networkMonitor: FakeNetworkMonitor(isOnline: true),
            offlineQueue: queue
        )
        sut.start()
        return sut
    }

    func test_failedSendIsPersisted_thenReplayedByDispatcher() async throws {
        await CacheCoordinator.shared.messages.invalidate(for: conversationId)
        let store = try makeStore()
        let queue = FakeOfflineMessageQueue()
        let sut = makeViewModel(store: store, service: failingService(), queue: queue)
        let outgoing = OutgoingMessage(
            conversationId: ConversationID(conversationId),
            content: "Bonjour",
            relation: .none,
            attachments: .none
        )

        let result = await sut.send(outgoing)

        guard case .failure(.queuedForRetry) = result else { return XCTFail("`.queuedForRetry` était attendu") }
        let enqueued = await queue.enqueuedItems
        let item = try XCTUnwrap(enqueued.first)
        let failedRow = try await store.record(item.clientMessageId)
        XCTAssertEqual(failedRow?.state, .queued)
        XCTAssertNotNil(failedRow?.lastError)

        let dispatcher = makeDispatcher(store: store, service: MockMessageService())
        try await dispatcher.dispatch(outboxRecord(for: item))

        let replayed = try await store.record(item.clientMessageId)
        XCTAssertEqual(replayed?.state, .sent)
        XCTAssertNotNil(replayed?.serverId)
    }

    func test_replayFailure_onOfflineStagedRow_persistsQueued_thenNextReplayAcknowledges() async throws {
        let store = try makeStore()
        try await store.persistence.insertOptimistic(
            SendingRowFixture.record(localId: "cid_off", conversationId: conversationId)
        )
        let item = OfflineQueueItem(conversationId: conversationId, content: "Bonjour", clientMessageId: "cid_off")

        do {
            try await makeDispatcher(store: store, service: failingService()).dispatch(outboxRecord(for: item))
            XCTFail("l'échec du rejeu devait être relancé")
        } catch {
            XCTAssertEqual((error as? URLError)?.code, .notConnectedToInternet)
        }
        let failedRow = try await store.record("cid_off")
        XCTAssertEqual(failedRow?.state, .queued)
        XCTAssertNotNil(failedRow?.lastError)

        try await makeDispatcher(store: store, service: MockMessageService()).dispatch(outboxRecord(for: item))

        let replayed = try await store.record("cid_off")
        XCTAssertEqual(replayed?.state, .sent)
    }

    /// Une bulle retombée dans la file est `.queued`, rendue `.slow` : cet état-là dessine une
    /// horloge simple et n'a pas d'anneau. Sa reprise doit la rendre `.sending`, sinon le cas même
    /// de #16275, l'échec en ligne puis le rejeu, publie une progression que personne ne voit.
    func test_replayUploader_bubbleFallenToTheOutbox_goesBackToSendingForItsRing() async throws {
        let store = try makeStore()
        let cmid = ClientMessageId.generate()
        try await store.persistence.insertOptimistic(
            SendingRowFixture.record(localId: cmid, conversationId: conversationId)
        )
        _ = try await store.persistence.applyEvent(localId: cmid, event: .sendFailed(URLError(.timedOut)))
        let fallen = try await store.record(cmid)
        XCTAssertEqual(fallen?.toMessage(currentUserId: userId).deliveryStatus, .slow)
        let baseURL = try XCTUnwrap(URL(string: "https://staging.meeshy.me"))

        _ = await makeDispatcher(store: store, service: MockMessageService())
            .replayUploader(baseURL: baseURL, for: cmid, stored: [])

        let replaying = try await store.record(cmid)
        XCTAssertEqual(replaying?.toMessage(currentUserId: userId).deliveryStatus, .sending)
        ReplayUploadProgressRelay.shared.stop(cmid)
    }

    /// La file durable tient le budget : une reprise qui échoue rend la bulle à `.queued`, jamais
    /// à `.failed` tant que la ligne a encore des essais devant elle.
    func test_replayFailures_beyondTheBubbleBudget_staySlowWhileTheOutboxRetries() async throws {
        let store = try makeStore()
        let item = OfflineQueueItem(conversationId: conversationId, content: "Bonjour", clientMessageId: "cid_budget")
        try await store.persistence.insertOptimistic(
            SendingRowFixture.record(localId: "cid_budget", conversationId: conversationId)
        )
        let dispatcher = makeDispatcher(store: store, service: failingService())

        for _ in 0...MessageStateMachine.maxRetries {
            _ = try await store.persistence.applyEvent(localId: "cid_budget", event: .startSending)
            try? await dispatcher.dispatch(outboxRecord(for: item))
            let row = try await store.record("cid_budget")
            XCTAssertEqual(row?.state, .queued)
            XCTAssertNotNil(row?.lastError)
        }
    }

    /// #25945 — au rejeu hors ligne comme à l'envoi direct, la ligne acceptée désigne la
    /// pièce téléversée, plus le fichier d'attente que la file efface.
    func test_replayAcknowledged_rowPointsToTheUploadedPiece() async throws {
        let store = try makeStore()
        let cmid = ClientMessageId.generate()
        let staged = MeeshyMessageAttachment(
            id: "local", fileName: "contrat.pdf", originalName: "contrat.pdf", mimeType: "application/pdf",
            fileSize: 4, fileUrl: "file:///tmp/pending-media/contrat.pdf", uploadedBy: userId
        )
        try await store.persistence.insertOptimistic(SendingRowFixture.record(localId: cmid, conversationId: conversationId))
        try await store.persistence.updateAttachmentsJson(localId: cmid, attachmentsJson: JSONEncoder().encode([staged]))
        let uploaded = try JSONDecoder().decode(TusUploadResult.self, from: Data("""
        {"id":"srv_piece","fileName":"contrat.pdf","originalName":"contrat.pdf","mimeType":"application/pdf",
         "fileSize":4,"fileUrl":"2026/10/68c07400/contrat.pdf"}
        """.utf8))

        await makeDispatcher(store: store, service: MockMessageService()).reconcileSuccessfulMessageSend(
            clientMessageId: cmid, serverId: "00000000000000000000d777", conversationId: conversationId, uploaded: [uploaded]
        )

        let row = try await store.record(cmid)
        let pieces = try JSONDecoder().decode([MeeshyMessageAttachment].self, from: XCTUnwrap(row?.attachmentsJson))
        XCTAssertEqual(pieces.map(\.id), ["srv_piece"])
        XCTAssertEqual(pieces.map(\.fileUrl), ["2026/10/68c07400/contrat.pdf"])
        XCTAssertEqual(row?.state, .sent)
    }

    func test_fanoutDeferral_doesNotTouchTheRow() async throws {
        let store = try makeStore()
        try await store.persistence.insertOptimistic(
            SendingRowFixture.record(localId: "cid_fan", conversationId: conversationId)
        )
        let item = OfflineQueueItem(
            conversationId: conversationId,
            content: "Bonjour",
            clientMessageId: "cid_fan",
            copyAttachmentsFromClientMessageId: "cid_origin_unresolved"
        )

        do {
            try await makeDispatcher(store: store, service: MockMessageService()).dispatch(outboxRecord(for: item))
            XCTFail("le report de fan-out devait être relancé")
        } catch {
            XCTAssertTrue(error is OutboxDeferralError)
        }

        let row = try await store.record("cid_fan")
        XCTAssertEqual(row?.state, .sending)
    }

    func test_persistsReplayFailure_excludesDeferralAndCancellation() {
        XCTAssertFalse(OutboxDispatcher.persistsReplayFailure(OutboxDeferralError.waitingForFanoutOrigin(clientMessageId: "c")))
        XCTAssertFalse(OutboxDispatcher.persistsReplayFailure(CancellationError()))
        XCTAssertTrue(OutboxDispatcher.persistsReplayFailure(URLError(.timedOut)))
    }
}
