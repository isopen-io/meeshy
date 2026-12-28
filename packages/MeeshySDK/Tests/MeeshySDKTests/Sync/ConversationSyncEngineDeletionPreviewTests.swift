import XCTest
import Combine
import GRDB
@testable import MeeshySDK

/// #26658 — le dernier message d'une conversation disparaît : sa ligne de liste cesse aussitôt de montrer son texte, sans
/// rien demander au serveur. Le message précédent arrive par le `conversation:updated` que la passerelle émet derrière.
///
/// La fiche répond ici ce que la passerelle sert : la date du dernier message, jamais le message. Le service est le
/// vrai, posé sur `MockAPIClient` : une lecture de la fiche, entière ou réduite à un champ, se compte donc.
final class ConversationSyncEngineDeletionPreviewTests: XCTestCase {

    private static let sentAt = Date(timeIntervalSince1970: 1_798_452_000)

    private struct Scene {
        let engine: ConversationSyncEngine
        let socket: MockMessageSocket
        let cache: CacheCoordinator
        let api: MockAPIClient

        func row(_ id: String = "c1") async -> MeeshyConversation? {
            await cache.conversations.load(for: "list").snapshot()?.first { $0.id == id }
        }
    }

    /// Une conversation dont la ligne décrit « m-last », et dont le cache des messages tient `messages`.
    private func makeScene(caching messages: [MeeshyMessage] = []) async throws -> Scene {
        let db = try DatabaseQueue()
        try AppDatabase.runMigrations(on: db)
        let socket = MockMessageSocket()
        let cache = CacheCoordinator(messageSocket: socket, socialSocket: MockSocialSocket(), db: db)
        let api = MockAPIClient()
        api.stubWire("/conversations/c1", json: """
        {"success":true,"data":{"id":"c1","type":"group","identifier":"mshy_c1","title":"Équipe","isActive":true,\
        "memberCount":3,"lastMessageAt":"2026-12-28T10:00:00.000Z","updatedAt":"2026-12-28T10:00:00.000Z",\
        "unreadCount":0,"participants":[]}}
        """)
        let engine = ConversationSyncEngine(
            cache: cache, conversationService: ConversationService(api: api), messageService: MockMessageService(),
            messageSocket: socket, socialSocket: MockSocialSocket(), api: api, syncDelta: MockSyncDeltaMuet(),
            currentUserId: { "me" })

        var row = TestFactories.makeConversation(id: "c1", type: .group, title: "Équipe")
        row.applyLastMessage(LastMessageFacet(
            id: "m-last", preview: "à effacer", senderName: "Ada", senderUserId: "u-ada", at: Self.sentAt))
        let other = TestFactories.makeConversation(
            id: "c2", type: .group, title: "Voisins", lastMessageAt: Self.sentAt.addingTimeInterval(-600))
        try await cache.conversations.save([row, other], for: "list")
        if !messages.isEmpty { try await cache.messages.save(messages, for: "c1") }
        await engine.startSocketRelay()
        return Scene(engine: engine, socket: socket, cache: cache, api: api)
    }

    private func message(_ id: String, _ content: String, before seconds: TimeInterval) -> MeeshyMessage {
        TestFactories.makeMessage(
            id: id, conversationId: "c1", content: content, createdAt: Self.sentAt.addingTimeInterval(-seconds))
    }

    /// Une charge du socket, lue par le décodeur que le socket utilise.
    private func served<Event: Decodable>(_ type: Event.Type, _ json: String) throws -> Event {
        try MeeshyCoders.decoder(.socket).decode(type, from: Data(json.utf8))
    }

    private func announceDeletion(on socket: MockMessageSocket) throws {
        socket.messageDeleted.send(try served(MessageDeletedEvent.self, """
        {"messageId":"m-last","conversationId":"c1","deletedAt":"2026-12-28T10:05:00.000Z"}
        """))
    }

    /// Ce que `emitConversationPreviewUpdate` envoie après la suppression : le message précédent, 20 minutes plus ancien.
    private func announcePredecessor(on socket: MockMessageSocket) throws {
        socket.conversationUpdated.send(try served(ConversationUpdatedEvent.self, """
        {"conversationId":"c1","updatedBy":{"id":"u-ada"},"updatedAt":"2026-12-28T10:05:00.000Z","previewRecalculated":true,\
        "lastMessageAt":"2026-12-28T09:40:00.000Z","lastMessageId":"m-previous","senderId":"p-bob",\
        "lastMessagePreview":"See you there","lastMessageTranslations":{"fr":"On se voit là-bas"},\
        "lastMessageOriginalLanguage":"en","lastMessageSenderName":"Bob","lastMessageSenderUserId":"u-bob",\
        "lastMessageAttachments":[],"lastMessageAttachmentCount":0,"lastMessageIsBlurred":false,\
        "lastMessageIsViewOnce":false,"lastMessageExpiresAt":null,"lastMessageType":"text","lastMessageEffectFlags":0,\
        "lastMessageEphemeralDuration":null,"lastMessageIsEncrypted":false,"lastMessageIsForwarded":false,\
        "lastMessageSystemEvent":null,"lastMessageCallSummary":null,"lastMessageBring":null,\
        "lastMessageAttachmentSummary":null,"lastMessageSticker":null,"lastMessageViewOnceConsumed":false,"location":null}
        """))
    }

    private func waitUntil(timeout: TimeInterval = 3, _ condition: () async -> Bool) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if await condition() { return true }
            try? await Task.sleep(nanoseconds: 10_000_000)
        }
        return await condition()
    }

    private func assertCleared(
        _ row: MeeshyConversation?, file: StaticString = #filePath, line: UInt = #line
    ) {
        XCTAssertNotNil(row, "la conversation reste dans la liste", file: file, line: line)
        XCTAssertNil(row?.lastMessageId, file: file, line: line)
        XCTAssertNil(row?.lastMessagePreview, "le texte retiré ne se lit plus", file: file, line: line)
        XCTAssertNil(row?.lastMessageSenderName, file: file, line: line)
        XCTAssertEqual(row?.lastMessageAt, Self.sentAt, "la ligne ne change pas de place toute seule", file: file, line: line)
    }

    // MARK: Aucun message précédent en cache

    func test_messageDeleted_withoutACachedSurvivor_clearsThePreviewWithoutAnyRequest() async throws {
        let scene = try await makeScene()

        try announceDeletion(on: scene.socket)

        let cleared = await waitUntil { await scene.row()?.lastMessageId == nil }
        XCTAssertTrue(cleared)
        assertCleared(await scene.row())
        XCTAssertEqual(scene.api.requests.map(\.endpoint), [], "la fiche ne porte pas le message précédent")
    }

    func test_conversationUpdated_afterTheDeletion_bringsThePreviousMessageWithoutAnyRequest() async throws {
        let scene = try await makeScene()
        try announceDeletion(on: scene.socket)
        _ = await waitUntil { await scene.row()?.lastMessageId == nil }

        try announcePredecessor(on: scene.socket)

        let replaced = await waitUntil { await scene.row()?.lastMessageId == "m-previous" }
        XCTAssertTrue(replaced)
        let row = await scene.row()
        XCTAssertEqual(row?.lastMessagePreview, "See you there")
        XCTAssertEqual(row?.resolvedLastMessagePreview(preferredLanguages: ["de", "fr"]), "On se voit là-bas")
        XCTAssertEqual(row?.lastMessageSenderName, "Bob")
        XCTAssertEqual(row?.lastMessageAt, Self.sentAt.addingTimeInterval(-1200))
        let order = await scene.cache.conversations.load(for: "list").snapshot()?.map(\.id)
        XCTAssertEqual(order, ["c2", "c1"], "la ligne redescend au rang du message qu'elle montre")
        XCTAssertEqual(scene.api.requests.map(\.endpoint), [])
    }

    func test_messageDeleted_immediatelyFollowedByConversationUpdated_endsOnThePreviousMessage() async throws {
        let scene = try await makeScene()

        try announceDeletion(on: scene.socket)
        try announcePredecessor(on: scene.socket)

        let replaced = await waitUntil { await scene.row()?.lastMessageId == "m-previous" }
        XCTAssertTrue(replaced, "le recalcul du serveur gagne sur l'effacement local")
        XCTAssertEqual(scene.api.requests.map(\.endpoint), [])
    }

    func test_messageExpired_withoutACachedSurvivor_clearsThePreviewWithoutAnyRequest() async throws {
        let scene = try await makeScene()

        scene.socket.messageExpired.send(
            try served(MessageExpiredEvent.self, #"{"messageId":"m-last","conversationId":"c1"}"#))

        let cleared = await waitUntil { await scene.row()?.lastMessageId == nil }
        XCTAssertTrue(cleared)
        assertCleared(await scene.row())
        XCTAssertEqual(scene.api.requests.map(\.endpoint), [])
    }

    /// Le serveur n'a jamais eu ce message : aucun `conversation:updated` ne suivra, et la ligne reste vide.
    func test_withdrawLocalMessage_withoutACachedSurvivor_clearsThePreviewWithoutAnyRequest() async throws {
        let scene = try await makeScene()

        await scene.engine.withdrawLocalMessage(conversationId: "c1", messageId: "m-last")

        assertCleared(await scene.row())
        XCTAssertEqual(scene.api.requests.map(\.endpoint), [])
    }

    // MARK: Un message précédent en cache

    func test_messageDeleted_withACachedSurvivor_showsItWithoutAnyRequest() async throws {
        let scene = try await makeScene(caching: [
            message("m-older", "Bonjour", before: 3600),
            message("m-previous", "On se voit là-bas", before: 1200),
            message("m-last", "à effacer", before: 0),
        ])

        try announceDeletion(on: scene.socket)

        let replaced = await waitUntil { await scene.row()?.lastMessageId == "m-previous" }
        XCTAssertTrue(replaced)
        let row = await scene.row()
        XCTAssertEqual(row?.lastMessagePreview, "On se voit là-bas")
        XCTAssertEqual(row?.lastMessageAt, Self.sentAt.addingTimeInterval(-1200))
        XCTAssertEqual(scene.api.requests.map(\.endpoint), [])
    }

    /// Un envoi pris pendant que le message précédent se prépare (ses traductions se lisent en base) garde la ligne.
    func test_withdrawLocalMessage_whileANewMessageIsSent_keepsTheNewMessageOnTheRow() async throws {
        let scene = try await makeScene(caching: [message("m-previous", "On se voit là-bas", before: 1200)])
        let sent = LastMessageFacet(
            id: "cid_new", preview: "Je pars", senderName: "Vous", at: Self.sentAt.addingTimeInterval(60))
        scene.engine.messageTranslationsReader = { [engine = scene.engine] _ in
            await engine.updateConversationAfterSend(sent, conversationId: "c1")
            return []
        }

        await scene.engine.withdrawLocalMessage(conversationId: "c1", messageId: "m-last")

        let row = await scene.row()
        XCTAssertEqual(row?.lastMessageId, "cid_new")
        XCTAssertEqual(row?.lastMessagePreview, "Je pars")
    }
}
