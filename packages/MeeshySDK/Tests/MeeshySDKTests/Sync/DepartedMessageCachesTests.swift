import XCTest
import GRDB
@testable import MeeshySDK

/// #26334 — au bout de sa durée de vie, un message quitte les caches du moteur :
/// le fil gardé, l'index des médias, les traductions, et la ligne de liste.
final class DepartedMessageCachesTests: XCTestCase {

    private static let peer = "c-awa"
    private static let start = Date(timeIntervalSince1970: 1_798_000_000)

    private struct Rig {
        let engine: ConversationSyncEngine
        let cache: CacheCoordinator
        let socket: MockMessageSocket
    }

    private func makeRig(rows: [MeeshyConversation], messages: [MeeshyMessage]) async throws -> Rig {
        let db = try DatabaseQueue()
        try AppDatabase.runMigrations(on: db)
        let socket = MockMessageSocket()
        let cache = CacheCoordinator(messageSocket: socket, socialSocket: MockSocialSocket(), db: db)
        let engine = ConversationSyncEngine(
            cache: cache, conversationService: MockConversationService(), messageService: MockMessageService(),
            messageSocket: socket, socialSocket: MockSocialSocket(), api: MockAPIClient(),
            syncDelta: MockSyncDeltaMuet(), currentUserId: { "u-lecteur" }
        )
        try await cache.conversations.save(rows, for: "list")
        for (conversationId, held) in Dictionary(grouping: messages, by: \.conversationId) {
            try await cache.messages.save(held, for: conversationId)
        }
        return Rig(engine: engine, cache: cache, socket: socket)
    }

    private func row(_ id: String = peer, showing last: String) -> MeeshyConversation {
        var row = TestFactories.makeConversation(id: id, identifier: id, type: .direct)
        row.lastMessageId = last
        row.lastMessagePreview = "texte de \(last)"
        return row
    }

    /// Le message n° `rank` du fil ; `seconds` : sa durée de vie, encore en cours.
    private func message(_ id: String, _ rank: Int, seconds: Int? = 3_600, in conversation: String = peer) -> MeeshyMessage {
        var message = TestFactories.makeMessage(
            id: id, conversationId: conversation, content: "texte de \(id)",
            createdAt: Self.start.addingTimeInterval(TimeInterval(rank)))
        message.lifetime = ServedMessageLifetime(seconds: seconds, endsAt: nil)
        return message
    }

    private func departed(_ id: String, in conversation: String = peer) -> DepartedMessage {
        DepartedMessage(localId: "cid-\(id)", serverId: id, conversationId: conversation)
    }

    private func held(_ rig: Rig, in conversation: String = peer) async -> [MeeshyMessage] {
        await rig.cache.messages.load(for: conversation).snapshot() ?? []
    }

    private func listed(_ rig: Rig, _ id: String = peer) async -> MeeshyConversation? {
        await rig.cache.conversations.load(for: "list").snapshot()?.first { $0.id == id }
    }

    private func waitUntil(_ condition: () async -> Bool) async -> Bool {
        for _ in 0..<100 {
            if await condition() { return true }
            try? await Task.sleep(nanoseconds: 20_000_000)
        }
        return await condition()
    }

    // MARK: - À l'échéance

    func test_withdraw_removesTheMessage_andTheListRowGoesBackToTheOneBefore() async throws {
        let rig = try await makeRig(
            rows: [row(showing: "m-3")], messages: [message("m-1", 1, seconds: nil), message("m-2", 2), message("m-3", 3)])

        await DepartedMessageCaches(engine: rig.engine).withdraw([departed("m-2"), departed("m-3")])

        let messages = await held(rig), listed = await listed(rig)
        XCTAssertEqual(messages.map(\.id), ["m-1"])
        XCTAssertEqual(listed?.lastMessageId, "m-1", "jamais l'autre message parti")
        XCTAssertEqual(listed?.lastMessagePreview, "texte de m-1")
    }

    func test_withdraw_anOlderMessage_leavesTheListRowAlone() async throws {
        let rig = try await makeRig(rows: [row(showing: "m-2")], messages: [message("m-1", 1), message("m-2", 2)])

        await DepartedMessageCaches(engine: rig.engine).withdraw([departed("m-1")])

        let listed = await listed(rig)
        XCTAssertEqual(listed?.lastMessagePreview, "texte de m-2")
    }

    func test_withdraw_theReplies_stayWithoutTheirQuote() async throws {
        var reply = message("m-2", 2)
        reply.replyToId = "m-1"
        reply.replyTo = ReplyReference(messageId: "m-1", authorName: "Awa", previewText: "SECRET")
        let rig = try await makeRig(rows: [row(showing: "m-2")], messages: [message("m-1", 1), reply])

        await DepartedMessageCaches(engine: rig.engine).withdraw([departed("m-1")])

        let messages = await held(rig)
        XCTAssertEqual(messages.map(\.id), ["m-2"])
        XCTAssertNil(messages.first?.replyTo)
        XCTAssertEqual(messages.first?.content, "texte de m-2")
    }

    func test_withdraw_forgetsItsTranslations() async throws {
        let rig = try await makeRig(rows: [], messages: [message("m-1", 1)])
        await rig.cache.cacheTranslation(TranslationEvent(messageId: "m-1", translations: [TranslationData(
            id: "tr-1", messageId: "m-1", sourceLanguage: "fr", targetLanguage: "en",
            translatedContent: "SECRET", translationModel: "nllb"
        )]))

        await DepartedMessageCaches(engine: rig.engine).withdraw([departed("m-1")])

        let translations = await rig.cache.cachedTranslations(for: "m-1")
        XCTAssertNil(translations)
    }

    /// Rien d'autre en cache, et `MockConversationService.getById` ne répond pas.
    func test_withdraw_nothingElseHeld_offline_blanksTheRow() async throws {
        let rig = try await makeRig(rows: [row(showing: "m-1")], messages: [message("m-1", 1)])

        await DepartedMessageCaches(engine: rig.engine).withdraw([departed("m-1")])

        let listed = await listed(rig)
        XCTAssertNotNil(listed, "la conversation reste dans la liste")
        XCTAssertNil(listed?.lastMessagePreview)
        XCTAssertNil(listed?.lastMessageId)
    }

    func test_blanking_onlyTheRowsThatStillShowTheDepartedMessage() {
        let rows = [row("c-1", showing: "m-1"), row("c-2", showing: "m-nouveau"), row("c-3", showing: "m-3")]

        let blanked = DepartedMessageCaches.blanking(["c-1": "m-1", "c-2": "m-2"], in: rows)

        XCTAssertEqual(blanked.map(\.lastMessagePreview), [nil, "texte de m-nouveau", "texte de m-3"])
        XCTAssertEqual(blanked.first?.lastMessageId, "m-1", "la relecture au serveur sait encore quoi remplacer")
    }

    // MARK: - Annoncé par le serveur

    func test_expired_aMessageWithALifetime_leavesNoTombstoneInTheThread() async throws {
        let rig = try await makeRig(
            rows: [row(showing: "m-2")], messages: [message("m-1", 1, seconds: nil), message("m-2", 2)])
        await rig.engine.startSocketRelay()

        rig.socket.messageExpired.send(MessageExpiredEvent(messageId: "m-2", conversationId: Self.peer))

        let left = await waitUntil { await self.held(rig).map(\.id) == ["m-1"] }
        XCTAssertTrue(left)
        let reverted = await waitUntil { await self.listed(rig)?.lastMessageId == "m-1" }
        XCTAssertTrue(reverted)
    }

    func test_deleted_aMessageWithALifetime_leavesNoTombstoneInTheThread() async throws {
        let rig = try await makeRig(
            rows: [row(showing: "m-1")], messages: [message("m-1", 1, seconds: nil), message("m-2", 2)])
        await rig.engine.startSocketRelay()

        rig.socket.messageDeleted.send(MessageDeletedEvent(messageId: "m-2", conversationId: Self.peer))

        let left = await waitUntil { await self.held(rig).map(\.id) == ["m-1"] }
        XCTAssertTrue(left)
    }

    /// Une flamme garde sa propre fin : elle reste au cache, vidée, comme avant.
    func test_expired_aFlameWithALifetime_keepsItsOwnEnd() async throws {
        var flame = message("m-1", 1)
        flame.effects.flags = [.ephemeral]
        flame.effects.ephemeralDuration = 30
        let rig = try await makeRig(rows: [], messages: [flame])
        await rig.engine.startSocketRelay()

        rig.socket.messageExpired.send(MessageExpiredEvent(messageId: "m-1", conversationId: Self.peer))

        let sealed = await waitUntil { await self.held(rig).first?.deletedAt != nil }
        XCTAssertTrue(sealed)
    }

    // MARK: - Ce qui peut remplir une ligne de liste

    func test_survivor_isNeverAMessagePastItsLifetime() {
        var past = message("m-2", 2)
        past.lifetime = ServedMessageLifetime(seconds: 3_600, endsAt: Self.start)
        let rows = [message("m-1", 1), past]

        XCTAssertEqual(
            ConversationSyncEngine.mostRecentSurvivor(in: rows, excluding: "gone", now: Self.start)?.id, "m-1")
        XCTAssertEqual(
            ConversationSyncEngine.mostRecentSurvivor(in: rows, excluding: "gone", now: Self.start.addingTimeInterval(-1))?.id, "m-2")
    }
}
