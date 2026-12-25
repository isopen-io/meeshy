import XCTest
import Combine
import GRDB
@testable import MeeshySDK

/// #26333 — les lignes que le serveur écrit au fil, reçues conversation FERMÉE.
/// Une trace et un avis de capture ne touchent jamais la ligne de liste ; un avis
/// réécrit (`message:edited`, `isEdited: false`) remplace sa ligne partout.
final class ConversationSyncEngineThreadNoticeTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_798_113_600)

    private struct Rig {
        let engine: ConversationSyncEngine
        let cache: CacheCoordinator
        let socket: MockMessageSocket
        let written: Written
    }

    /// Ce que le moteur a remis à la base du compte, et ce qu'il a remis au chemin des éditions.
    private actor Written {
        private(set) var whole: [APIMessage] = []
        private(set) var mutations: [RealtimeMessageMutation] = []
        func add(_ messages: [APIMessage]) { whole += messages }
        func add(_ mutation: RealtimeMessageMutation) { mutations.append(mutation) }
    }

    private func makeRig(row: MeeshyConversation) async throws -> Rig {
        let db = try DatabaseQueue()
        try AppDatabase.runMigrations(on: db)
        let cache = CacheCoordinator(messageSocket: MockMessageSocket(), socialSocket: MockSocialSocket(), db: db)
        let socket = MockMessageSocket()
        let engine = ConversationSyncEngine(
            cache: cache, conversationService: MockConversationService(), messageService: MockMessageService(),
            messageSocket: socket, socialSocket: MockSocialSocket(), api: MockAPIClient(), syncDelta: MockSyncDeltaMuet()
        )
        let written = Written()
        engine.apiMessagePersistor = { await written.add($0) }
        engine.realtimeMessagePersistor = { await written.add($0) }
        try await cache.conversations.save([row], for: "list")
        await engine.startSocketRelay()
        return Rig(engine: engine, cache: cache, socket: socket, written: written)
    }

    private func row(lastMessageId: String = "m-text") -> MeeshyConversation {
        MeeshyConversation(id: "c-1", identifier: "c-1", type: .group, lastMessageAt: now,
                           lastMessagePreview: "À demain", lastMessageId: lastMessageId)
    }

    private func line(
        id: String, metadata: String, at time: String = "12:10:00", updated: String = "12:10:00",
        edited: Bool = false, extra: String = ""
    ) throws -> APIMessage {
        let json = """
        {"id":"\(id)","conversationId":"c-1","senderId":"p-awa","content":"repli français","originalLanguage":"fr",
         "messageType":"system","messageSource":"system","createdAt":"2026-12-24T\(time).000Z",
         "updatedAt":"2026-12-24T\(updated).000Z"\(edited ? #","isEdited":false,"editedAt":"2026-12-24T\#(updated).000Z""# : "")\(extra),
         "metadata":\(metadata)}
        """
        return try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data(json.utf8))
    }

    private func trace(count: Int = 1) -> String {
        #"{"kind":"conversation-trace","actor":{"participantId":"p-awa","displayName":"Awa","isAnonymous":false},"action":"peek"\#(count > 1 ? #","count":\#(count)"# : "")}"#
    }

    private func lifetime(_ seconds: Int) -> String {
        #"{"kind":"message-lifetime","actor":{"participantId":"p-awa","displayName":"Awa"},"seconds":\#(seconds)}"#
    }

    private func settle() async throws { try await Task.sleep(nanoseconds: 300_000_000) }

    private func listed(_ rig: Rig) async -> MeeshyConversation? {
        await rig.cache.conversations.load(for: "list").snapshot()?.first { $0.id == "c-1" }
    }

    private func held(_ rig: Rig) async -> [MeeshyMessage] {
        await rig.cache.messages.load(for: "c-1").snapshot() ?? []
    }

    // MARK: - La ligne de liste

    func test_trace_entersTheThread_andLeavesTheListRowAlone() async throws {
        let rig = try await makeRig(row: row())
        rig.socket.messageReceived.send(try line(id: "t-1", metadata: trace()))
        try await settle()

        let messages = await held(rig), whole = await rig.written.whole, listed = await listed(rig)
        XCTAssertEqual(messages.map(\.id), ["t-1"], "la trace est au fil")
        XCTAssertEqual(whole.map(\.id), ["t-1"], "et dans la base du compte")
        XCTAssertEqual(listed?.lastMessageId, "m-text")
        XCTAssertEqual(listed?.lastMessagePreview, "À demain")
        XCTAssertEqual(listed?.lastMessageAt, now, "elle ne remonte pas la conversation")
    }

    func test_lifetimeNotice_isTheListRowsLastMessage() async throws {
        let rig = try await makeRig(row: row())
        rig.socket.messageReceived.send(try line(id: "l-1", metadata: lifetime(3_600)))
        try await settle()

        let listed = await listed(rig)
        XCTAssertEqual(listed?.lastMessageId, "l-1")
    }

    func test_survivor_isNeverAThreadOnlyLine() throws {
        let text = MeeshyMessage(id: "m-1", conversationId: "c-1", content: "Bonjour", createdAt: now)
        let peek = try line(id: "t-1", metadata: trace()).toMessage(currentUserId: "u-me")
        XCTAssertGreaterThan(peek.createdAt, text.createdAt)
        XCTAssertEqual(ConversationSyncEngine.mostRecentSurvivor(in: [text, peek], excluding: "gone")?.id, "m-1")
    }

    // MARK: - Un avis réécrit

    func test_edited_rewritesTheWholeLineInPlace_neverAsAnEdit() async throws {
        let rig = try await makeRig(row: row())
        rig.socket.messageReceived.send(try line(id: "t-1", metadata: trace()))
        rig.socket.messageReceived.send(try line(id: "t-2", metadata: lifetime(43_200), at: "12:11:00", updated: "12:11:00"))
        rig.socket.messageEdited.send(
            try line(id: "t-1", metadata: trace(count: 3), updated: "12:14:00", edited: true, extra: #","lifetimeSeconds":3600,"lifetimeEndsAt":null"#))
        try await settle()

        let messages = await held(rig), whole = await rig.written.whole, mutations = await rig.written.mutations
        XCTAssertEqual(messages.map(\.id), ["t-1", "t-2"], "la ligne garde sa place")
        let rewritten = try XCTUnwrap(messages.first)
        XCTAssertEqual(rewritten.threadNotice, .trace(.init(
            actor: .init(participantId: "p-awa", displayName: "Awa", isAnonymous: false), action: .peek, count: 3)))
        XCTAssertFalse(rewritten.isEdited)
        XCTAssertEqual(rewritten.lifetime?.seconds, 3_600)
        XCTAssertEqual(whole.map(\.id), ["t-1", "t-2", "t-1"], "la base reçoit la ligne entière")
        XCTAssertTrue(mutations.isEmpty, "jamais le chemin d'une édition")
    }

    /// `systemEvent` accompagne l'avis réécrit : la ligne de liste le compose.
    func test_edited_lastMessage_refreshesTheListRow() async throws {
        let rig = try await makeRig(row: row(lastMessageId: "l-1"))
        rig.socket.messageEdited.send(try line(
            id: "l-1", metadata: lifetime(3_600), updated: "12:14:00", edited: true,
            extra: #","systemEvent":{"key":"system.message-lifetime","params":{"actor":"Awa","seconds":3600}}"#))
        try await settle()

        let listed = await listed(rig)
        XCTAssertEqual(listed?.lastMessageNature?.systemEvent?.key, "system.message-lifetime")
    }

    /// Un avis que cette version ne sait pas encore lire se réécrit aussi en entier, durée de vie comprise.
    func test_edited_aSystemLineOfAnUnknownKind_isRewrittenWhole() async throws {
        let rig = try await makeRig(row: row())
        let kind = #"{"kind":"conversation-weather","sky":"clear"}"#
        rig.socket.messageReceived.send(try line(
            id: "s-1", metadata: kind, extra: #","lifetimeSeconds":3600,"lifetimeEndsAt":"2026-12-24T13:10:00.000Z""#))
        rig.socket.messageEdited.send(try line(
            id: "s-1", metadata: kind, updated: "12:14:00", edited: true, extra: #","lifetimeSeconds":null,"lifetimeEndsAt":null"#))
        try await settle()

        let messages = await held(rig), whole = await rig.written.whole, mutations = await rig.written.mutations
        XCTAssertEqual(messages.map(\.id), ["s-1"])
        XCTAssertNil(messages.first?.lifetime, "elle dira sa durée avec sa date")
        XCTAssertEqual(whole.map(\.id), ["s-1", "s-1"])
        XCTAssertTrue(mutations.isEmpty)
    }

    // MARK: - Un message modifié par son auteur

    /// `message:edited` ne ressert ni la durée de vie, ni toujours la citation : ce qu'il tait reste.
    func test_edited_aMessage_keepsItsLifetime_andTheQuoteTheFrameDoesNotWithdraw() async throws {
        let quote = ReplyReference(messageId: "m-cite", authorName: "Awa", previewText: "Code 4521")
        for withdrawn in [false, true] {
            let rig = try await makeRig(row: row())
            var mine = MeeshyMessage(id: "m-1", conversationId: "c-1", content: "J'arrive", createdAt: now)
            mine.lifetime = ServedMessageLifetime(seconds: 3_600, endsAt: now.addingTimeInterval(3_600))
            mine.replyToId = "m-cite"
            mine.replyTo = quote
            try await rig.cache.messages.save([mine], for: "c-1")

            rig.socket.messageEdited.send(try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data("""
            {"id":"m-1","conversationId":"c-1","senderId":"p-awa","content":"J'arrive à midi","originalLanguage":"fr",
             "messageType":"text","messageSource":"user","createdAt":"2026-12-24T12:00:00.000Z",
             "updatedAt":"2026-12-24T12:14:00.000Z","isEdited":true,"editedAt":"2026-12-24T12:14:00.000Z",
             "replyToId":"m-cite"\(withdrawn ? #","replyTo":null"# : "")}
            """.utf8)))
            try await settle()

            let messages = await held(rig), mutations = await rig.written.mutations
            let after = try XCTUnwrap(messages.first)
            XCTAssertEqual(after.content, "J'arrive à midi")
            XCTAssertEqual(after.lifetime, mine.lifetime)
            XCTAssertEqual(after.replyTo, withdrawn ? nil : quote)
            XCTAssertEqual(after.replyToId, "m-cite")
            guard case .edited(_, _, _, _, _, let told)? = mutations.first else { return XCTFail("\(mutations)") }
            XCTAssertEqual(told, withdrawn ? .withdrawn : .untouched, "la base suit la même loi")
        }
    }

    // MARK: - Une livraison rejouée

    func test_admitting_replacesANotice_keepsAMessage() throws {
        let first = try line(id: "t-1", metadata: trace()).toMessage(currentUserId: "u-me")
        let again = try line(id: "t-1", metadata: trace(count: 2)).toMessage(currentUserId: "u-me")
        let text = MeeshyMessage(id: "m-1", conversationId: "c-1", content: "Bonjour", createdAt: now)
        var other = text
        other.content = "autre"

        XCTAssertEqual(ThreadNoticeRewrite.admitting(again, into: [first, text]).first?.threadNotice, again.threadNotice)
        XCTAssertEqual(ThreadNoticeRewrite.admitting(other, into: [first, text]).map(\.content), [first.content, "Bonjour"])
        XCTAssertEqual(ThreadNoticeRewrite.admitting(text, into: [first], limit: 1).map(\.id), ["m-1"], "le plafond du cache tient")
    }

    /// La même version resservie sans sa date garde la mienne ; une version neuve fait foi.
    func test_admitting_theSameVersionAgain_keepsItsDate() throws {
        let dated = #","lifetimeSeconds":3600,"lifetimeEndsAt":"2026-12-24T13:10:00.000Z""#
        let held = try line(id: "t-1", metadata: trace(), extra: dated).toMessage(currentUserId: "u-me")
        let again = try line(id: "t-1", metadata: trace()).toMessage(currentUserId: "u-me")
        let rewritten = try line(id: "t-1", metadata: trace(count: 2), updated: "12:14:00").toMessage(currentUserId: "u-me")

        XCTAssertNotNil(held.lifetime)
        XCTAssertEqual(ThreadNoticeRewrite.admitting(again, into: [held]).first?.lifetime, held.lifetime)
        XCTAssertNil(ThreadNoticeRewrite.admitting(rewritten, into: [held]).first?.lifetime)
    }
}
