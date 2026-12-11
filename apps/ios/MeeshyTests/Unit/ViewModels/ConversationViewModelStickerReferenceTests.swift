import XCTest
import GRDB
@testable import Meeshy
import MeeshySDK

/// **Un sticker choisi par sa RÉFÉRENCE part comme un message `sticker`** (#23147, lot I-send).
///
/// UNE référence, ZÉRO pièce jointe, aucun téléversement : la bulle optimiste le dessine aussitôt par la
/// référence (chemin de lecture d'I2), la file durable le garde et le rejoue sous la même clé, un refus
/// définitif de la passerelle retire la bulle, et une conversation chiffrée n'en reçoit rien en clair.
@MainActor
final class ConversationViewModelStickerReferenceTests: XCTestCase {

    private let conversationId = "00000000000000000000ac01"
    private let userId = "00000000000000000000ac99"

    private struct Fixture {
        let sut: ConversationViewModel
        let messageService: MockMessageService
        let messageSocket: MockMessageSocket
        let offlineQueue: FakeOfflineMessageQueue
    }

    override func tearDown() async throws {
        MessageSocketManager.shared.isConnected = false
        try await super.tearDown()
    }

    private func makeFixture(isOnline: Bool = true, restSendFailure: Error? = nil,
                             ledger: EndToEndRegimeLedger = EndToEndRegimeLedger()) async throws -> Fixture {
        await CacheCoordinator.shared.messages.invalidate(for: conversationId)
        let auth = MockAuthManager()
        auth.simulateLoggedIn(user: MeeshyUser(id: userId, username: "ref", displayName: "Ref User"))
        let messageService = MockMessageService()
        if let restSendFailure { messageService.sendResult = .failure(restSendFailure) }
        let messageSocket = MockMessageSocket()
        let offlineQueue = FakeOfflineMessageQueue()
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        MessageSocketManager.shared.isConnected = isOnline
        let persistence = MessagePersistenceActor(dbWriter: pool)
        let sut = ConversationViewModel(
            conversationId: conversationId,
            authManager: auth,
            messageService: messageService,
            conversationService: MockConversationService(),
            reactionService: MockReactionService(),
            reportService: MockReportService(),
            messageSocket: messageSocket,
            dependencies: ConversationDependencies(
                persistence: persistence,
                collaborators: ConversationCollaborators(
                    persistence: persistence, syncEngine: ConversationSyncEngine.shared,
                    messageService: messageService, regimeLedger: ledger
                )
            ),
            networkMonitor: FakeNetworkMonitor(isOnline: isOnline),
            offlineQueue: offlineQueue
        )
        sut.start()
        return Fixture(sut: sut, messageService: messageService, messageSocket: messageSocket, offlineQueue: offlineQueue)
    }

    private static func packRef() throws -> StickerReference {
        .pack(try XCTUnwrap(PackStickerRef(pack: "mee", rev: 2, key: "salut", alt: "👋")))
    }

    private func outgoing(_ sticker: MessageSticker) -> OutgoingMessage {
        StickerSendRoute.outgoing(sticker: sticker, conversationId: ConversationID(conversationId),
                                  relation: .none, protection: nil, originalLanguage: "fr")
    }

    private static let route = OutgoingReplyRoute(pending: nil, conversationIsDirect: false, participantUserId: nil)

    // MARK: - Une référence, zéro pièce jointe

    func test_send_aPackReference_restBodyIsTheReferenceAlone() async throws {
        let fx = try await makeFixture()
        let sticker = MessageSticker.byReference(try Self.packRef())

        let ok = await fx.sut.send(outgoing(sticker)).isAccepted

        XCTAssertTrue(ok)
        let request = try XCTUnwrap(fx.messageService.lastSendRequest)
        XCTAssertEqual(request.messageType, "sticker")
        XCTAssertEqual(request.sticker?.ref, try Self.packRef())
        XCTAssertNil(request.attachmentIds, "zéro pièce jointe : rien n'a été téléversé")
        XCTAssertNil(request.content, "le texte est composé par la passerelle")
    }

    func test_send_aPackReference_optimisticBubbleDrawsTheReference() async throws {
        let fx = try await makeFixture()
        let sticker = MessageSticker.byReference(try Self.packRef())

        _ = await fx.sut.send(outgoing(sticker))

        _ = await MessageStoreObservationHelper.awaitCondition { fx.sut.messages.first?.sticker?.ref != nil }
        let bubble = try XCTUnwrap(fx.sut.messages.first)
        XCTAssertEqual(bubble.sticker?.ref, try Self.packRef())
        XCTAssertEqual(bubble.messageType, .sticker)
        XCTAssertTrue(bubble.attachments.isEmpty)
        let drawn = try XCTUnwrap(BubbleContentBuilder.resolveSticker(of: bubble))
        XCTAssertEqual(BubbleSticker.RenderSource.drawnReference(of: drawn), try Self.packRef(),
                       "la bulle se dessine par la référence, comme un message servi (I2)")
    }

    // MARK: - Hors ligne : la file garde la référence, le rejeu la porte une fois

    func test_send_offline_queuesTheReference_andItsReplayCarriesIt() async throws {
        let fx = try await makeFixture(isOnline: false)
        let sticker = MessageSticker.byReference(try Self.packRef())

        let ok = await fx.sut.send(outgoing(sticker)).isAccepted

        XCTAssertTrue(ok)
        let items = await fx.offlineQueue.enqueuedItems
        XCTAssertEqual(items.count, 1, "un seul envoi en file")
        let item = try XCTUnwrap(items.first)
        XCTAssertEqual(item.sticker?.ref, try Self.packRef())
        XCTAssertNil(item.attachmentIds)
        let replay = OutboxDispatcher.textReplayRequest(for: item, copyAttachmentsFromMessageId: nil)
        XCTAssertEqual(replay.messageType, "sticker")
        XCTAssertEqual(replay.sticker?.ref, try Self.packRef())
        XCTAssertEqual(replay.clientMessageId, item.clientMessageId, "le rejeu garde la clé : la passerelle dédoublonne")
        _ = await MessageStoreObservationHelper.awaitCondition { fx.sut.messages.first?.sticker?.ref != nil }
        XCTAssertEqual(fx.sut.messages.first?.id, item.clientMessageId)
        XCTAssertEqual(fx.sut.messages.first?.messageType, .sticker)
    }

    // MARK: - Refus définitif : retour arrière

    func test_send_refusedWithAStickerCode_withdrawsTheBubble_withoutReplay() async throws {
        let refusal = MeeshyError.rejected(APIRejection(statusCode: 400, code: "STICKER_PACK_ITEM_UNKNOWN",
                                                        message: "Ce sticker n’existe pas dans la version de pack citée"))
        let fx = try await makeFixture(restSendFailure: refusal)
        let sticker = MessageSticker.byReference(try Self.packRef())

        let result = await fx.sut.send(outgoing(sticker))

        guard case .failure(.stickerReferenceRefused) = result else {
            return XCTFail("un refus codé de la référence est définitif, reçu \(result)")
        }
        XCTAssertEqual(fx.messageSocket.sendViaSocketFallbackCallCount, 0, "aucun repli socket ne rejoue le refus")
        let queued = await fx.offlineQueue.enqueuedItems
        XCTAssertTrue(queued.isEmpty, "aucune file ne rejoue le refus")
        let withdrawn = await MessageStoreObservationHelper.awaitCondition { fx.sut.messages.isEmpty }
        XCTAssertTrue(withdrawn, "la bulle optimiste est retirée")
    }

    /// Un 400 SANS code est ce que la passerelle rend pour toute erreur de `handleMessage`, passagère comprise :
    /// le sticker n'est pas perdu, l'envoi suit le chemin normal (repli socket, puis file).
    func test_send_refusedWithoutCode_keepsTheBubble_andQueuesItForRetry() async throws {
        let refusal = MeeshyError.server(statusCode: 400, message: "Erreur lors de l'envoi du message")
        let fx = try await makeFixture(restSendFailure: refusal)
        let sticker = MessageSticker.byReference(try Self.packRef())

        let result = await fx.sut.send(outgoing(sticker))

        if case .failure(.stickerReferenceRefused) = result {
            return XCTFail("un 400 sans code n'est pas un refus de la référence")
        }
        let queued = await fx.offlineQueue.enqueuedItems
        XCTAssertEqual(queued.count, 1, "la file rejouera l'envoi")
        XCTAssertEqual(queued.first?.sticker?.ref, try Self.packRef())
        let kept = await MessageStoreObservationHelper.awaitCondition { fx.sut.messages.first?.sticker?.ref != nil }
        XCTAssertTrue(kept, "la bulle reste")
    }

    // MARK: - La porte de la conversation

    func test_dispatch_aReference_outsideEndToEnd_sendsIt() async throws {
        let fx = try await makeFixture()
        var composer = ConversationComposerState()
        var refusals: [String] = []

        StickerSendRoute.dispatch(try Self.packRef(), route: Self.route, composer: &composer, viewModel: fx.sut) { refusals.append($0) }

        let sent = await MessageStoreObservationHelper.awaitCondition { fx.messageService.sendCallCount == 1 }
        XCTAssertTrue(sent)
        XCTAssertTrue(refusals.isEmpty)
        XCTAssertEqual(fx.messageService.lastSendRequest?.sticker?.ref, try Self.packRef())
    }

    func test_dispatch_aReference_inAnEncryptedConversation_sendsNothing() async throws {
        let ledger = EndToEndRegimeLedger()
        ledger.learnEndToEnd(for: conversationId)
        let fx = try await makeFixture(ledger: ledger)
        var composer = ConversationComposerState()
        var refusals: [String] = []

        StickerSendRoute.dispatch(try Self.packRef(), route: Self.route, composer: &composer, viewModel: fx.sut) { refusals.append($0) }

        XCTAssertEqual(refusals, [EndToEndSendRefusal.contentUnsealable.userMessage],
                       "la phrase que le chemin de l'image dit déjà dans une conversation chiffrée")
        XCTAssertEqual(fx.messageService.sendCallCount, 0, "aucune référence en clair vers une conversation chiffrée")
        XCTAssertTrue(fx.sut.messages.isEmpty)
    }
}
