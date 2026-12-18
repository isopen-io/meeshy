import XCTest
import GRDB
import MeeshySDK
@testable import Meeshy

// MARK: - Tests

@MainActor
final class ConversationCommandHandlerTests: XCTestCase {

    private let conversationId = "000000000000000000000099"
    private let currentUserId = "000000000000000000000001"
    private let otherUserId = "000000000000000000000002"

    // MARK: - Factory

    private func makeSUT(
        messageService: MockMessageService = MockMessageService()
    ) throws -> (
        sut: ConversationCommandHandler,
        state: ConversationStateStore,
        messageService: MockMessageService,
        persistence: MessagePersistenceActor
    ) {
        let db = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: db)
        let persistence = MessagePersistenceActor(dbWriter: db)
        let state = ConversationStateStore()
        let sut = ConversationCommandHandler(
            state: state,
            conversationId: conversationId,
            messageService: messageService,
            persistence: persistence
        )
        return (sut, state, messageService, persistence)
    }

    private func makeMessage(
        id: String = "msg1",
        senderId: String? = nil,
        isMe: Bool = false,
        createdAt: Date = Date()
    ) -> Message {
        Message(
            id: id,
            conversationId: conversationId,
            senderId: senderId ?? (isMe ? currentUserId : otherUserId),
            content: "Test message",
            createdAt: createdAt,
            updatedAt: createdAt,
            deliveryStatus: Message.DeliveryStatus.sent,
            isMe: isMe
        )
    }

    // MARK: - canDeleteForEveryone

    /// #11214 — « Supprimer pour tous » suit `admitMessageDelete` : l'auteur,
    /// sans fenêtre. Le client imposait 2 h que le serveur n'impose pas.
    func test_canDeleteForEveryone_ownRecentMessage_returnsTrue() throws {
        let (sut, _, _, _) = try makeSUT()
        XCTAssertTrue(sut.canDeleteForEveryone(makeMessage(isMe: true, createdAt: Date())))
    }

    func test_canDeleteForEveryone_ownMessageOlderThanTwoHours_staysTrue() throws {
        let (sut, _, _, _) = try makeSUT()
        let old = makeMessage(isMe: true, createdAt: Date().addingTimeInterval(-(30 * 24 * 3600)))

        XCTAssertTrue(sut.canDeleteForEveryone(old), "le serveur n'impose aucune fenêtre à l'auteur")
    }

    func test_canDeleteForEveryone_otherUserMessage_returnsFalse() throws {
        let (sut, _, _, _) = try makeSUT()
        XCTAssertFalse(sut.canDeleteForEveryone(makeMessage(isMe: false, createdAt: Date())),
            "Other user's message must never be deletable by everyone from this client")
    }

    func test_canDeleteForEveryone_alreadyDeletedMessage_returnsFalse() throws {
        let (sut, _, _, _) = try makeSUT()
        var gone = makeMessage(isMe: true, createdAt: Date())
        gone.deletedAt = Date()

        XCTAssertFalse(sut.canDeleteForEveryone(gone), "un message supprimé ne se supprime plus que pour soi")
    }

    // MARK: - consumeViewOnce

    func test_consumeViewOnce_success_returnsTrue() async throws {
        let mockService = MockMessageService()
        let (sut, _, _, _) = try makeSUT(messageService: mockService)

        let result = await sut.consumeViewOnce(messageId: "local-msg-1", serverId: "srv-msg-1")

        XCTAssertTrue(result, "consumeViewOnce must return true on successful API call")
    }

    func test_consumeViewOnce_success_callsServiceWithCorrectParams() async throws {
        let mockService = MockMessageService()
        let (sut, _, _, _) = try makeSUT(messageService: mockService)

        _ = await sut.consumeViewOnce(messageId: "local-msg-1", serverId: "srv-msg-1")

        XCTAssertEqual(mockService.consumeViewOnceCallCount, 1,
            "consumeViewOnce must call the message service exactly once")
    }

    func test_consumeViewOnce_failure_returnsFalse() async throws {
        let mockService = MockMessageService()
        mockService.consumeViewOnceResult = .failure(NSError(domain: "test", code: 500))
        let (sut, _, _, _) = try makeSUT(messageService: mockService)

        let result = await sut.consumeViewOnce(messageId: "local-msg-1", serverId: "srv-msg-1")

        XCTAssertFalse(result, "consumeViewOnce must return false when the API call fails")
    }

    func test_consumeViewOnce_failure_setsStateError() async throws {
        let mockService = MockMessageService()
        mockService.consumeViewOnceResult = .failure(NSError(domain: "test", code: 500, userInfo: [NSLocalizedDescriptionKey: "Server error"]))
        let (sut, state, _, _) = try makeSUT(messageService: mockService)

        _ = await sut.consumeViewOnce(messageId: "local-msg-1", serverId: "srv-msg-1")

        XCTAssertNotNil(state.error, "consumeViewOnce failure must surface an error message in state")
    }

    func test_consumeViewOnce_success_doesNotSetStateError() async throws {
        let mockService = MockMessageService()
        let (sut, state, _, _) = try makeSUT(messageService: mockService)

        _ = await sut.consumeViewOnce(messageId: "local-msg-1", serverId: "srv-msg-1")

        XCTAssertNil(state.error, "consumeViewOnce success must not set an error on state")
    }

    // MARK: - Rig (commandes d'un message)

    private final class TestClock {
        var now = Date(timeIntervalSince1970: 1_000)
    }

    private struct Rig {
        let sut: ConversationCommandHandler
        let persistence: MockConversationCommandPersistence
        let service: MockMessageService
        let queue: FakeOfflineMessageQueue
        let network: FakeNetworkMonitor
        let outbox: MockReactionOutbox
        let attachments: MockAttachmentDeleting
        let clock: TestClock
        let hiding: FakePersonalHiding
        let projection: ProjectionLog
    }

    /// Le masquage PERSONNEL côté serveur (#11221) : il note ce qu'on lui
    /// demande, ce que l'écran montrait et ce que la base avait déjà subi à
    /// l'instant de l'appel.
    nonisolated final class FakePersonalHiding: PersonalMessageHiding, @unchecked Sendable {
        var hidden: [String] = []
        var bulk: [[String]] = []
        var failure: Error?
        var probe: (log: ProjectionLog, persistence: MockConversationCommandPersistence)?
        var concealedAtCall: [String]?
        var storeCallsAtCall: [MockConversationCommandPersistence.Call]?

        func hideForMe(messageId: String) async throws {
            hidden.append(messageId)
            try await answer()
        }

        func hideForMe(messageIds: [String]) async throws {
            bulk.append(messageIds)
            try await answer()
        }

        private func answer() async throws {
            if let probe {
                concealedAtCall = await MainActor.run { probe.log.concealed }
                storeCallsAtCall = await probe.persistence.calls
            }
            if let failure { throw failure }
        }
    }

    /// La projection du fil telle que le handler la commande : ce qui est
    /// caché, ce qui est rendu.
    @MainActor final class ProjectionLog {
        var concealed: [String] = []
        var revealed: [String] = []

        var projection: ForMeProjection {
            ForMeProjection(
                conceal: { self.concealed += $0 },
                reveal: { self.revealed += $0 }
            )
        }
    }

    private func makeRig(isOnline: Bool = true) -> Rig {
        let persistence = MockConversationCommandPersistence()
        let service = MockMessageService()
        let queue = FakeOfflineMessageQueue()
        let network = FakeNetworkMonitor(isOnline: isOnline)
        let outbox = MockReactionOutbox()
        let attachments = MockAttachmentDeleting()
        let clock = TestClock()
        let hiding = FakePersonalHiding()
        let sut = ConversationCommandHandler(
            state: ConversationStateStore(),
            conversationId: conversationId,
            messageService: service,
            persistence: persistence,
            offlineQueue: queue,
            networkMonitor: network,
            reactionOutbox: outbox,
            attachments: attachments,
            personalHiding: hiding,
            now: { clock.now }
        )
        return Rig(
            sut: sut, persistence: persistence, service: service, queue: queue,
            network: network, outbox: outbox, attachments: attachments, clock: clock,
            hiding: hiding, projection: ProjectionLog()
        )
    }

    // MARK: - Épingle

    func test_togglePin_serviceFailure_restoresPreviousPin_andReturnsUserFacingFailure() async {
        let rig = makeRig()
        rig.service.pinResult = .failure(NSError(domain: "t", code: 1, userInfo: [NSLocalizedDescriptionKey: "refus"]))

        let failure = await rig.sut.togglePin(
            messageId: "m1", serverId: "s1", previous: MessagePinState(pinnedAt: nil, pinnedBy: nil), currentUserId: "u1"
        )

        let calls = await rig.persistence.calls
        XCTAssertEqual(failure?.userMessage, "refus")
        XCTAssertEqual(calls.count, 2)
        guard case .updatePinned(_, let pinnedAt, let pinnedBy) = calls[0] else { return XCTFail("pose d'abord") }
        XCTAssertNotNil(pinnedAt)
        XCTAssertEqual(pinnedBy, "u1")
        XCTAssertEqual(calls[1], .updatePinned(localId: "m1", pinnedAt: nil, pinnedBy: nil))
    }

    func test_togglePin_alreadyPinned_unpinsOptimistically_andRestoresOnFailure() async {
        let rig = makeRig()
        rig.service.unpinResult = .failure(NSError(domain: "t", code: 1))
        let pinnedAt = Date(timeIntervalSince1970: 50)

        let failure = await rig.sut.togglePin(
            messageId: "m1", serverId: "s1", previous: MessagePinState(pinnedAt: pinnedAt, pinnedBy: "u2"), currentUserId: "u1"
        )

        let calls = await rig.persistence.calls
        XCTAssertNotNil(failure)
        XCTAssertEqual(calls, [
            .updatePinned(localId: "m1", pinnedAt: nil, pinnedBy: nil),
            .updatePinned(localId: "m1", pinnedAt: pinnedAt, pinnedBy: "u2"),
        ])
    }

    // MARK: - Suppression

    func test_deleteMessage_offline_marksDeleted_enqueuesDelete_neverCallsService() async {
        let rig = makeRig(isOnline: false)

        let failure = await rig.sut.deleteForEveryone(messageId: "m1", serverId: "s1")

        let calls = await rig.persistence.calls
        let deletes = await rig.queue.enqueuedDeletes
        XCTAssertNil(failure)
        XCTAssertEqual(calls, [.markDeleted(localId: "m1")])
        XCTAssertEqual(deletes.map(\.messageId), ["s1"])
        XCTAssertEqual(deletes.map(\.clientMessageId), ["m1"])
        XCTAssertEqual(rig.service.deleteCallCount, 0)
    }

    func test_deleteMessage_serviceFailure_marksUndeleted_andReturnsFailure() async {
        let rig = makeRig()
        rig.service.deleteResult = .failure(NSError(domain: "t", code: 1, userInfo: [NSLocalizedDescriptionKey: "non"]))

        let failure = await rig.sut.deleteForEveryone(messageId: "m1", serverId: "s1")

        let calls = await rig.persistence.calls
        XCTAssertEqual(failure?.userMessage, "non")
        XCTAssertEqual(calls, [.markDeleted(localId: "m1"), .markUndeleted(localId: "m1")])
    }

    func test_deleteMessage_failedDelivery_cancelsOutboxRow_andNeverMarksDeleted() async {
        let rig = makeRig()

        await rig.sut.withdrawUnsent(messageId: "m1")

        let cancelled = await rig.queue.cancelledPendingSendClientMessageIds
        let cleared = await rig.queue.clearedSendMessageRowClientMessageIds
        let calls = await rig.persistence.calls
        XCTAssertEqual(cancelled, ["m1"])
        XCTAssertEqual(cleared, ["m1"])
        XCTAssertTrue(calls.isEmpty)
    }

    func test_removeForModeration_offline_refusesWithoutTouchingTheStore() async {
        let rig = makeRig(isOnline: false)

        let failure = await rig.sut.removeForModeration(messageId: "m1", serverId: "s1", reason: "spam")

        let calls = await rig.persistence.calls
        XCTAssertNotNil(failure)
        XCTAssertTrue(calls.isEmpty)
    }

    // MARK: - Supprimer pour moi, PARTOUT (#11221)

    private func forMe(_ id: String) -> ForMeTarget {
        ForMeTarget(messageId: id, serverId: "srv-\(id)")
    }

    func test_deleteForMe_online_concealsAtOnce_andTouchesTheStoreOnlyAfterTheServerAgreed() async {
        let rig = makeRig()
        rig.hiding.probe = (log: rig.projection, persistence: rig.persistence)

        let failure = await rig.sut.deleteForMe([forMe("m1")], projection: rig.projection.projection)

        let calls = await rig.persistence.calls
        XCTAssertNil(failure)
        XCTAssertEqual(rig.hiding.concealedAtCall, ["m1"], "optimiste : le message a quitté l'écran AVANT la réponse du serveur")
        XCTAssertEqual(rig.hiding.storeCallsAtCall, [], "la base n'est jamais purgée avant l'accord du serveur")
        XCTAssertEqual(rig.hiding.hidden, ["srv-m1"], "le serveur reçoit l'id SERVEUR — les autres appareils du lecteur suivent")
        XCTAssertEqual(calls, [.purgeMessages(ids: ["m1"])], "la base n'est purgée qu'après l'accord")
        XCTAssertTrue(rig.projection.revealed.isEmpty)
    }

    /// Le constat de la revue : refus du serveur ET relecture impossible ne
    /// doivent jamais faire perdre un message — il n'y a rien à relire sur le
    /// réseau, la ligne n'a pas quitté la base.
    func test_deleteForMe_serverRefuses_revealsFromMemory_andTheRowNeverLeftTheStore() async {
        let rig = makeRig()
        rig.hiding.failure = NSError(domain: "t", code: 1, userInfo: [NSLocalizedDescriptionKey: "refus"])

        let failure = await rig.sut.deleteForMe([forMe("m1")], projection: rig.projection.projection)

        let calls = await rig.persistence.calls
        XCTAssertEqual(failure?.userMessage, "refus")
        XCTAssertEqual(rig.projection.revealed, ["m1"], "le retour arrière rend le message au fil")
        XCTAssertTrue(calls.isEmpty, "aucune purge sur refus : la ligne, ses traductions et son outbox sont intactes")
    }

    func test_deleteForMe_offline_refusesWithoutConcealingAnything() async {
        let rig = makeRig(isOnline: false)

        let failure = await rig.sut.deleteForMe([forMe("m1")], projection: rig.projection.projection)

        let calls = await rig.persistence.calls
        XCTAssertNotNil(failure, "hors ligne, un masquage qui ne partirait jamais reviendrait au prochain chargement")
        XCTAssertTrue(calls.isEmpty)
        XCTAssertTrue(rig.hiding.hidden.isEmpty)
        XCTAssertTrue(rig.projection.concealed.isEmpty)
    }

    /// Une SÉLECTION part en UNE requête (`bulk/delete-for-me`, 100 au plus),
    /// jamais en cent appels en série.
    func test_deleteForMe_selection_leavesInOneBulkRequest() async {
        let rig = makeRig()

        let failure = await rig.sut.deleteForMe([forMe("a"), forMe("b"), forMe("c")], projection: rig.projection.projection)

        let calls = await rig.persistence.calls
        XCTAssertNil(failure)
        XCTAssertTrue(rig.hiding.hidden.isEmpty, "aucun appel unitaire pour une sélection")
        XCTAssertEqual(rig.hiding.bulk, [["srv-a", "srv-b", "srv-c"]])
        XCTAssertEqual(rig.projection.concealed, ["a", "b", "c"])
        XCTAssertEqual(calls, [.purgeMessages(ids: ["a", "b", "c"])])
    }

    func test_deleteForMe_selectionRefused_revealsEveryMessage() async {
        let rig = makeRig()
        rig.hiding.failure = NSError(domain: "t", code: 403, userInfo: [NSLocalizedDescriptionKey: "Not a member"])

        let failure = await rig.sut.deleteForMe([forMe("a"), forMe("b")], projection: rig.projection.projection)

        let calls = await rig.persistence.calls
        XCTAssertNotNil(failure)
        XCTAssertEqual(rig.projection.revealed, ["a", "b"])
        XCTAssertTrue(calls.isEmpty)
    }

    func test_deleteForMe_nothingAdmitted_isANoOp() async {
        let rig = makeRig()

        let failure = await rig.sut.deleteForMe([], projection: rig.projection.projection)

        XCTAssertNil(failure)
        XCTAssertTrue(rig.hiding.hidden.isEmpty)
        XCTAssertTrue(rig.hiding.bulk.isEmpty)
        XCTAssertTrue(rig.projection.concealed.isEmpty)
    }

    // MARK: - Retrait d'une sélection (#11159)

    private func selection(
        _ id: String, mine: Bool = false, unsent: Bool = false
    ) -> SelectionRemovalTarget {
        SelectionRemovalTarget(messageId: id, serverId: "srv-\(id)", isMine: mine, isUnsent: unsent)
    }

    func test_removeSelection_offline_refusesBeforeDiscardingOrTouchingTheStore() async {
        let rig = makeRig(isOnline: false)
        var discarded: [String] = []

        let failure = await rig.sut.removeSelection(
            [selection("a"), selection("b", mine: true, unsent: true)], reason: "spam"
        ) { discarded.append($0) }

        let calls = await rig.persistence.calls
        XCTAssertNotNil(failure)
        XCTAssertTrue(discarded.isEmpty)
        XCTAssertTrue(calls.isEmpty)
        XCTAssertEqual(rig.service.deleteCallCount, 0)
    }

    func test_removeSelection_mixed_othersCarryTheReason_ownLeaveWithoutOne_unsentAreOnlyDiscarded() async {
        let rig = makeRig()
        var discarded: [String] = []

        let failure = await rig.sut.removeSelection(
            [selection("a"), selection("mine", mine: true), selection("draft", mine: true, unsent: true)],
            reason: "Propos haineux"
        ) { discarded.append($0) }

        let calls = await rig.persistence.calls
        XCTAssertNil(failure)
        XCTAssertEqual(discarded, ["draft"])
        XCTAssertEqual(calls, [.markDeleted(localId: "a"), .markDeleted(localId: "mine")])
        XCTAssertEqual(rig.service.deleteCallCount, 2)
        XCTAssertEqual(rig.service.deleteReasonsByMessageId["srv-a"], .some("Propos haineux"))
        XCTAssertEqual(rig.service.deleteReasonsByMessageId["srv-mine"], .some(nil))
    }

    func test_removeSelection_oneRefusal_restoresOnlyThatMessage_andReportsTheFailure() async {
        let rig = makeRig()
        rig.service.deleteFailingMessageIds = ["srv-b"]

        let failure = await rig.sut.removeSelection([selection("a"), selection("b")], reason: "spam") { _ in }

        let calls = await rig.persistence.calls
        XCTAssertNotNil(failure)
        XCTAssertEqual(calls, [.markDeleted(localId: "a"), .markDeleted(localId: "b"), .markUndeleted(localId: "b")])
    }

    // MARK: - Édition

    func test_editMessage_serviceFailure_restoresOriginal_andDropsEditHistory() async {
        let rig = makeRig()
        rig.service.editResult = .failure(NSError(domain: "t", code: 1, userInfo: [NSLocalizedDescriptionKey: "échec"]))
        let serverId = "edit-failure-srv-1"
        var hookCalls = 0

        let failure = await rig.sut.editMessage(
            messageId: "m1", serverId: serverId, content: "  nouveau  ", originalContent: "ancien",
            beforeOptimisticWrite: { hookCalls += 1 }
        )

        let calls = await rig.persistence.calls
        XCTAssertEqual(failure?.userMessage, "échec")
        XCTAssertEqual(hookCalls, 1)
        XCTAssertEqual(calls.first, .markEditedLocally(localId: "m1", newContent: "nouveau"))
        XCTAssertEqual(calls.last, .markEdited(localId: "m1", newContent: "ancien", editedAt: Date(timeIntervalSince1970: 1_000)))
        XCTAssertTrue(EditHistoryStore.shared.revisions(for: serverId).isEmpty)
    }

    func test_editMessage_blankContent_isNoOp() async {
        let rig = makeRig()

        let failure = await rig.sut.editMessage(
            messageId: "m1", serverId: "s1", content: "   ", originalContent: "ancien", beforeOptimisticWrite: {}
        )

        let calls = await rig.persistence.calls
        XCTAssertNil(failure)
        XCTAssertTrue(calls.isEmpty)
        XCTAssertEqual(rig.service.editCallCount, 0)
    }

    func test_editMessage_offline_enqueuesEdit_andKeepsTheOptimisticContent() async {
        let rig = makeRig(isOnline: false)

        let failure = await rig.sut.editMessage(
            messageId: "m1", serverId: "s1", content: "nouveau", originalContent: "ancien", beforeOptimisticWrite: {}
        )

        let edits = await rig.queue.enqueuedEdits
        let calls = await rig.persistence.calls
        XCTAssertNil(failure)
        XCTAssertEqual(edits.map(\.content), ["nouveau"])
        XCTAssertEqual(calls, [.markEditedLocally(localId: "m1", newContent: "nouveau")])
    }

    /// #24359 (H2) — la langue se change EN MODIFIANT le message.
    func test_editMessage_withDeclaredLanguage_sendsItToTheServer() async {
        let rig = makeRig()

        _ = await rig.sut.editMessage(
            messageId: "m1", serverId: "s1", content: "Hola", originalContent: "Bonjour",
            originalLanguage: "es", beforeOptimisticWrite: {}
        )

        XCTAssertEqual(rig.service.editCallCount, 1)
        XCTAssertEqual(rig.service.lastEditOriginalLanguage, "es")
    }

    func test_editMessage_withoutDeclaredLanguage_leavesTheLanguageUntouched() async {
        let rig = makeRig()

        _ = await rig.sut.editMessage(
            messageId: "m1", serverId: "s1", content: "Bonsoir", originalContent: "Bonjour", beforeOptimisticWrite: {}
        )

        XCTAssertEqual(rig.service.editCallCount, 1)
        XCTAssertNil(rig.service.lastEditOriginalLanguage)
    }

    func test_editMessage_offline_queuesTheDeclaredLanguage() async {
        let rig = makeRig(isOnline: false)

        _ = await rig.sut.editMessage(
            messageId: "m1", serverId: "s1", content: "Hola", originalContent: "Bonjour",
            originalLanguage: "es", beforeOptimisticWrite: {}
        )

        let edits = await rig.queue.enqueuedEdits
        XCTAssertEqual(edits.map(\.originalLanguage), ["es"])
    }

    // MARK: - Réactions

    func test_reactionTokenBucket_allowsBurstOfTen_thenRefuses_thenRefillsAtThreePerSecond() {
        let rig = makeRig()

        let burst = (0..<10).map { _ in rig.sut.consumeReactionToken() }
        let eleventh = rig.sut.consumeReactionToken()
        rig.clock.now = rig.clock.now.addingTimeInterval(1)
        let afterOneSecond = (0..<4).map { _ in rig.sut.consumeReactionToken() }

        XCTAssertTrue(burst.allSatisfy { $0 })
        XCTAssertFalse(eleventh)
        XCTAssertEqual(afterOneSecond, [true, true, true, false])
    }

    func test_addReaction_writesThroughPersistence_andQueuesAnAddOnTheServerId() async {
        let rig = makeRig()

        rig.sut.addReaction(localId: "m1", remoteId: "s1", participantId: "u1", emoji: "🔥")
        var calls = await rig.persistence.calls
        for _ in 0..<500 where calls.isEmpty || rig.outbox.enqueued.isEmpty {
            await Task.yield()
            calls = await rig.persistence.calls
        }

        XCTAssertEqual(rig.outbox.enqueued, [
            MockReactionOutbox.Enqueued(messageId: "s1", emoji: "🔥", action: .add, conversationId: conversationId)
        ])
        XCTAssertEqual(calls, [.appendReaction(localId: "m1", emoji: "🔥", participantId: "u1")])
    }

    func test_removeReaction_writesThroughPersistence_andQueuesARemove() async {
        let rig = makeRig()

        rig.sut.removeReaction(localId: "m1", remoteId: "s1", participantId: "u1", emoji: "🔥")
        var calls = await rig.persistence.calls
        for _ in 0..<500 where calls.isEmpty || rig.outbox.enqueued.isEmpty {
            await Task.yield()
            calls = await rig.persistence.calls
        }

        XCTAssertEqual(rig.outbox.enqueued.map(\.action), [.remove])
        XCTAssertEqual(calls, [.removeReaction(localId: "m1", emoji: "🔥", participantId: "u1")])
    }

    // MARK: - Compensations de l'outbox

    private func makeExhausted(
        kind: OutboxKind, reaction: OfflineRetrySuccess.ReactionContext? = nil, id: String = "m1"
    ) -> OfflineRetryExhausted {
        OfflineRetryExhausted(kind: kind, clientMessageId: id, conversationId: conversationId, reaction: reaction)
    }

    func test_compensate_retryExhaustedReactionAdd_removesOptimisticReaction() async {
        let rig = makeRig()
        let payload = makeExhausted(kind: .sendReaction, reaction: .init(messageId: "m1", emoji: "👍", action: .add))

        await rig.sut.compensate(payload, currentUserId: "u1", serverId: { $0 })

        let calls = await rig.persistence.calls
        XCTAssertEqual(calls, [.removeReaction(localId: "m1", emoji: "👍", participantId: "u1")])
    }

    func test_compensate_retryExhaustedReactionRemove_reappendsTheReaction() async {
        let rig = makeRig()
        let payload = makeExhausted(kind: .sendReaction, reaction: .init(messageId: "m1", emoji: "👍", action: .remove))

        await rig.sut.compensate(payload, currentUserId: "u1", serverId: { _ in "srv" })

        let calls = await rig.persistence.calls
        XCTAssertEqual(calls, [.appendReaction(localId: "m1", emoji: "👍", participantId: "u1")])
    }

    func test_compensate_retryExhaustedEdit_restoresLastRevision() async {
        let rig = makeRig()
        let serverId = "compensate-edit-srv-1"
        EditHistoryStore.shared.recordRevision(messageId: serverId, previousContent: "avant")

        await rig.sut.compensate(makeExhausted(kind: .editMessage), currentUserId: "u1", serverId: { _ in serverId })

        let calls = await rig.persistence.calls
        XCTAssertEqual(calls, [.markEditedLocally(localId: "m1", newContent: "avant")])
        XCTAssertTrue(EditHistoryStore.shared.revisions(for: serverId).isEmpty)
    }

    func test_compensate_retryExhaustedDelete_marksUndeleted() async {
        let rig = makeRig()

        await rig.sut.compensate(makeExhausted(kind: .deleteMessage), currentUserId: "u1", serverId: { $0 })

        let calls = await rig.persistence.calls
        XCTAssertEqual(calls, [.markUndeleted(localId: "m1")])
    }

    func test_compensate_otherKinds_doNothing() async {
        let rig = makeRig()

        await rig.sut.compensate(makeExhausted(kind: .blockUser), currentUserId: "u1", serverId: { $0 })

        let calls = await rig.persistence.calls
        XCTAssertTrue(calls.isEmpty)
    }

    // MARK: - Pièces jointes

    func test_removeAttachment_serviceFailure_restoresOriginalAttachmentsJson() async throws {
        let rig = makeRig()
        rig.attachments.failure = NSError(domain: "t", code: 1, userInfo: [NSLocalizedDescriptionKey: "nope"])
        let keep = MeeshyMessageAttachment(id: "a1")
        let drop = MeeshyMessageAttachment(id: "a2")

        let failure = await rig.sut.removeAttachment(messageId: "m1", attachmentId: "a2", original: [keep, drop])

        let calls = await rig.persistence.calls
        let storedJson = await rig.persistence.lastAttachmentsJson
        let restored = try JSONDecoder().decode([MeeshyMessageAttachment].self, from: try XCTUnwrap(storedJson))
        XCTAssertEqual(failure?.userMessage, "nope")
        XCTAssertEqual(calls.count, 2)
        XCTAssertEqual(restored.map(\.id), ["a1", "a2"])
    }

    func test_removeAttachment_success_writesTheRemainingAttachmentsOnly() async throws {
        let rig = makeRig()

        let failure = await rig.sut.removeAttachment(
            messageId: "m1", attachmentId: "a2", original: [MeeshyMessageAttachment(id: "a1"), MeeshyMessageAttachment(id: "a2")]
        )

        let storedJson = await rig.persistence.lastAttachmentsJson
        let remaining = try JSONDecoder().decode([MeeshyMessageAttachment].self, from: try XCTUnwrap(storedJson))
        XCTAssertNil(failure)
        XCTAssertEqual(remaining.map(\.id), ["a1"])
        XCTAssertEqual(rig.attachments.deleted, ["a2"])
    }

    // MARK: - Texte d'erreur

    func test_userFacingMessage_serverError_isGeneric_otherErrors_keepDescription() {
        let generic = ConversationErrorText.message(for: MeeshyError.server(statusCode: 500, message: "debug interne"))
        let kept = ConversationErrorText.message(for: NSError(domain: "t", code: 1, userInfo: [NSLocalizedDescriptionKey: "lisible"]))

        XCTAssertNotEqual(generic, "debug interne")
        XCTAssertEqual(kept, "lisible")
    }
}
