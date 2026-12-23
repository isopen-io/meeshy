import Combine
import GRDB
import XCTest
@testable import MeeshySDK

/// L'indicateur Bring d'un message de conversation (#26042) : lu du fil, gardé par le cache, projeté sur la ligne de
/// liste et sur la citation. Il ne fait jamais échouer un décodage ; illisible, il est absent et `content` s'affiche.
final class BringMarkTests: XCTestCase {

    private static let bringId = "6720aa00000000000000c042"
    private static let sent = BringMark(bringId: bringId, phrase: .message(.needHelp))
    private static let reply = BringMark(bringId: bringId, phrase: .reply(.yoBro))

    private static var unreadable: [Any] {[
        NSNull(), "bring", 3,
        ["bringId": bringId, "direction": "elsewhere", "phrase": "ok", "kind": "bring"],
        ["bringId": "court", "direction": "reply", "phrase": "ok", "kind": "bring"],
        ["direction": "reply", "phrase": "ok", "kind": "bring"],
        ["bringId": bringId, "direction": "reply", "phrase": "ok", "kind": "call"],
    ]}

    private func wire(_ direction: String, _ phrase: String, kind: Bool = false) -> [String: Any] {
        let mark: [String: Any] = ["bringId": Self.bringId, "direction": direction, "phrase": phrase]
        return kind ? mark.merging(["kind": "bring"]) { $1 } : mark
    }

    private func decode<T: Decodable>(_ type: T.Type, _ body: [String: Any]) throws -> T {
        try MeeshyCoders.decoder(.api).decode(type, from: JSONSerialization.data(withJSONObject: body))
    }

    private func message(id: String = "m-1", content: String = "J'ai besoin d'aide", _ extra: [String: Any] = [:]) throws -> APIMessage {
        try decode(APIMessage.self, [
            "id": id, "conversationId": "c-1", "senderId": "p-awa", "content": content,
            "messageType": "text", "messageSource": "user", "createdAt": "2026-12-23T10:00:00.000Z",
        ].merging(extra) { $1 })
    }

    // MARK: - Le fil

    func test_everyPhrase_isReadFromMetadata_andWrittenBackTheSame() throws {
        let phrases = BringMessage.allCases.map { ("sent", $0.rawValue, BringMark.Phrase.message($0)) }
            + BringStopReply.allCases.map { ("reply", $0.rawValue, BringMark.Phrase.reply($0)) }
        for (direction, raw, phrase) in phrases {
            let expected = BringMark(bringId: Self.bringId, phrase: phrase)
            XCTAssertEqual(try message(["metadata": wire(direction, raw, kind: true)]).bringMark, expected)
            let written = try JSONSerialization.jsonObject(with: JSONEncoder().encode(expected)) as? [String: String]
            XCTAssertEqual(written, ["kind": "bring", "bringId": Self.bringId, "direction": direction, "phrase": raw])
        }
    }

    func test_aPhraseUnknownOrUnreadable_countsAsAbsent_andTheMarkStays() throws {
        for (direction, phrases, expected) in [
            ("sent", ["dance", "ok", 3, NSNull()] as [Any], BringMark.Phrase.message(nil)),
            ("reply", ["dance", "need_help", 3, NSNull()], .reply(nil)),
        ] {
            for phrase in phrases {
                let metadata: [String: Any] = ["kind": "bring", "bringId": Self.bringId, "direction": direction, "phrase": phrase]
                XCTAssertEqual(try message(["metadata": metadata]).bringMark, BringMark(bringId: Self.bringId, phrase: expected), "\(phrase)")
            }
        }
    }

    func test_aMarkWithoutPhrase_isKeptOnEverySurface_inBothDirections() throws {
        try assertEverySurfaceKeeps(direction: "sent", BringMark(bringId: Self.bringId, phrase: .message(nil)))
        try assertEverySurfaceKeeps(direction: "reply", BringMark(bringId: Self.bringId, phrase: .reply(nil)))
    }

    private func assertEverySurfaceKeeps(direction: String, _ free: BringMark) throws {
        let hoisted: [String: Any] = ["bringId": Self.bringId, "direction": direction]
        let metadata = hoisted.merging(["kind": "bring"]) { $1 }
        XCTAssertEqual(try message(["metadata": metadata]).bringMark, free)
        XCTAssertEqual(try message(["replyTo": ["id": "m-0", "content": "x", "bring": hoisted]]).replyTo?.bring, free)
        XCTAssertEqual(try conversation(hoisted).lastMessageBring, free)
        XCTAssertEqual(try updated(hoisted).lastMessageNature?.bring, free)
        let written = try JSONSerialization.jsonObject(with: JSONEncoder().encode(free)) as? [String: String]
        XCTAssertEqual(written, ["kind": "bring", "bringId": Self.bringId, "direction": direction])
    }

    func test_anUnreadableMark_leavesTheMessageAndItsContent() throws {
        for metadata in Self.unreadable + [wire("sent", "need_help")] {
            let read = try message(["metadata": metadata])
            XCTAssertNil(read.bringMark, "\(metadata)")
            XCTAssertEqual(read.content, "J'ai besoin d'aide")
        }
    }

    func test_theMessageStaysAnOrdinaryTextOfItsAuthor() throws {
        let shown = try message(["metadata": wire("sent", "need_help", kind: true)]).toMessage(currentUserId: "me")
        XCTAssertEqual(shown.bringMark, Self.sent)
        XCTAssertEqual(shown.messageSource, .user)
        XCTAssertEqual(shown.messageType, .text)
        XCTAssertNil(shown.joinNotice)
        XCTAssertNil(shown.captureNotice)
        XCTAssertNil(shown.callActionNotice)
    }

    func test_anEditedOrDeletedMessage_losesItsMark() throws {
        XCTAssertNil(try message(["isEdited": true, "metadata": wire("sent", "need_help", kind: true)]).bringMark)

        let marked = MeeshyMessage(conversationId: "c-1", content: "x", bringMark: Self.sent)
        var edited = marked
        edited.isEdited = true
        XCTAssertNil(edited.bringMark)
        var deleted = marked
        deleted.deletedAt = Date()
        XCTAssertNil(deleted.bringMark)
    }

    func test_theThreadCache_keepsTheMark() throws {
        let marked = MeeshyMessage(conversationId: "c-1", content: "Yo Bro", bringMark: Self.reply)
        let reread = try JSONDecoder().decode(MeeshyMessage.self, from: JSONEncoder().encode(marked))
        XCTAssertEqual(reread.bringMark, Self.reply)
    }

    // MARK: - La base

    private func makeActor() throws -> (MessagePersistenceActor, DatabaseQueue) {
        let queue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queue)
        return (MessagePersistenceActor(dbWriter: queue), queue)
    }

    private func rows(_ queue: DatabaseQueue) throws -> [MessageRecord] {
        try MessagePersistenceActor(dbWriter: queue).messages(for: "c-1", limit: 10)
    }

    func test_theMarkSurvivesARelaunch_andTheSocketEchoNeitherDoublesNorDropsIt() async throws {
        let (actor, queue) = try makeActor()
        let mark = ["metadata": wire("sent", "need_help", kind: true)]
        try await actor.upsertFromAPIMessages([message(mark)])
        XCTAssertEqual(try rows(queue).map { $0.toMessage(currentUserId: "me").bringMark }, [Self.sent])

        try await actor.upsertFromAPIMessages([message(mark)])
        try await actor.upsertFromAPIMessages([message()])

        XCTAssertEqual(try rows(queue).map { $0.toMessage(currentUserId: "me").bringMark }, [Self.sent])
    }

    func test_anEdit_removesTheMarkFromTheDatabase() async throws {
        let mark = ["metadata": wire("sent", "need_help", kind: true)]

        let (bySocket, socketQueue) = try makeActor()
        try await bySocket.upsertFromAPIMessages([message(mark)])
        try await bySocket.markEdited(localId: "m-1", newContent: "Ça va", editedAt: Date())
        XCTAssertNil(try XCTUnwrap(rows(socketQueue).first).joinNoticeJson)

        let (byPage, pageQueue) = try makeActor()
        try await byPage.upsertFromAPIMessages([message(mark)])
        try await byPage.upsertFromAPIMessages([message(content: "Ça va", ["isEdited": true])])
        XCTAssertNil(try XCTUnwrap(rows(pageQueue).first).joinNoticeJson)
    }

    func test_aDeletion_removesTheMarkFromTheDatabase() async throws {
        let (actor, queue) = try makeActor()
        try await actor.upsertFromAPIMessages([message(["metadata": wire("sent", "need_help", kind: true)])])
        try await actor.markDeleted(localId: "m-1", deletedAt: Date())
        let stored = try await queue.read { db in
            try Data.fetchOne(db, sql: "SELECT joinNoticeJson FROM messages WHERE serverId = 'm-1'")
        }
        XCTAssertNil(stored)
    }

    // MARK: - La citation

    func test_theQuoteCarriesTheMark_engravesIt_andLosesItWhenTheParentIsEdited() async throws {
        let quoting = try message(id: "m-2", content: "J'arrive", [
            "replyToId": "m-1",
            "replyTo": ["id": "m-1", "content": "J'ai besoin d'aide", "senderId": "p-awa", "bring": wire("sent", "need_help")],
        ])
        XCTAssertEqual(quoting.replyTo?.bring, Self.sent)
        XCTAssertEqual(quoting.toMessage(currentUserId: "me").replyTo?.quotedBring, Self.sent)

        let (actor, queue) = try makeActor()
        try await actor.upsertFromAPIMessages([message(["metadata": wire("sent", "need_help", kind: true)]), quoting])
        func quote() throws -> ReplyReference? {
            try rows(queue).first { $0.serverId == "m-2" }?.toMessage(currentUserId: "me").replyTo
        }
        XCTAssertEqual(try quote()?.quotedBring, Self.sent)

        try await actor.markEdited(localId: "m-1", newContent: "Ça va", editedAt: Date())
        XCTAssertEqual(try quote()?.previewText, "Ça va")
        XCTAssertNil(try quote()?.quotedBring)
    }

    func test_anUnreadableQuoteMark_keepsTheQuote() throws {
        for bring in Self.unreadable {
            let read = try message(["replyTo": ["id": "m-0", "content": "Salut", "bring": bring]])
            XCTAssertEqual(read.replyTo?.content, "Salut")
            XCTAssertNil(read.replyTo?.bring, "\(bring)")
        }
    }

    func test_aProtectedQuote_keepsTheMarkWithoutItsPhrase_andADeletedOneHasNone() throws {
        let silent = BringMark(bringId: Self.bringId, phrase: .message(nil))
        for (state, expected) in [
            (["isViewOnce": true], silent), (["isEncrypted": true], silent), (["deletedAt": "2026-12-23T10:01:00.000Z"], nil),
        ] as [([String: Any], BringMark?)] {
            let quoted: [String: Any] = ["id": "m-0", "content": "x", "bring": wire("sent", "need_help")]
            let read = try message(["replyTo": quoted.merging(state) { $1 }])
            XCTAssertEqual(read.toMessage(currentUserId: "me").replyTo?.quotedBring, expected, "\(state)")
        }
    }

    func test_followingTexts_keepTheQuoteMark() {
        var quote = ReplyReference(messageId: "m-0", authorName: "Awa", previewText: "x")
        quote.quotedBring = Self.sent
        XCTAssertEqual(quote.withPreviewText("y").quotedBring, Self.sent)
    }

    // MARK: - La liste

    private func conversation(_ bring: Any?) throws -> MeeshyConversation {
        var last: [String: Any] = [
            "id": "m-1", "content": "J'ai besoin d'aide", "createdAt": "2026-12-23T10:00:00.000Z", "messageType": "text",
        ]
        last["bring"] = bring
        return try decode(APIConversation.self, [
            "id": "c-1", "type": "direct", "createdAt": "2026-12-23T09:00:00.000Z", "lastMessage": last,
        ]).toConversation(currentUserId: "me")
    }

    func test_theRowReadsTheMark_andItsCacheKeepsIt() throws {
        let row = try conversation(wire("sent", "need_help"))
        XCTAssertEqual(row.lastMessageBring, Self.sent)
        let reread = try JSONDecoder().decode(MeeshyConversation.self, from: JSONEncoder().encode(row))
        XCTAssertEqual(reread.lastMessageBring, Self.sent)
        XCTAssertNil(try conversation(nil).lastMessageBring)
    }

    func test_anUnreadableRowMark_keepsTheRow() throws {
        for bring in Self.unreadable {
            let row = try conversation(bring)
            XCTAssertEqual(row.lastMessagePreview, "J'ai besoin d'aide")
            XCTAssertEqual(row.lastMessageNature?.messageType, "text")
            XCTAssertNil(row.lastMessageBring, "\(bring)")
        }
    }

    private func updated(_ bring: Any) throws -> ConversationUpdatedEvent {
        try decode(ConversationUpdatedEvent.self, [
            "conversationId": "c-1", "updatedAt": "2026-12-23T10:00:00.000Z",
            "lastMessageId": "m-1", "lastMessageAt": "2026-12-23T10:00:00.000Z",
            "lastMessagePreview": "J'ai besoin d'aide", "lastMessageType": "text", "lastMessageBring": bring,
        ])
    }

    func test_conversationUpdated_setsTheMark_andNullClearsIt() throws {
        XCTAssertEqual(try updated(wire("reply", "yo_bro")).lastMessageNature?.bring, Self.reply)
        for bring in Self.unreadable {
            let nature = try XCTUnwrap(updated(bring).lastMessageNature, "sans nature, la ligne garderait l'ancien indicateur")
            XCTAssertNil(nature.bring)
        }
    }

    func test_theFacetOfAReceivedMessage_carriesTheMark_withoutItsPhraseOnceSealed() {
        let nature = LastMessageNature(message: MeeshyMessage(conversationId: "c-1", content: "x", bringMark: Self.sent))
        XCTAssertEqual(nature.bring, Self.sent)
        XCTAssertEqual(nature.sealedEndToEnd.bring, BringMark(bringId: Self.bringId, phrase: .message(nil)))
        XCTAssertEqual(LastMessageNature(bring: Self.reply).sealedEndToEnd.bring, BringMark(bringId: Self.bringId, phrase: .reply(nil)))
        XCTAssertFalse(LastMessageNature(bring: Self.sent).isEmpty)
    }

    func test_anEditedLastMessage_clearsTheMarkOfItsRow() async throws {
        let queue = try DatabaseQueue()
        try AppDatabase.runMigrations(on: queue)
        let cache = CacheCoordinator(messageSocket: MockMessageSocket(), socialSocket: MockSocialSocket(), db: queue)
        let socket = MockMessageSocket()
        let engine = ConversationSyncEngine(
            cache: cache, conversationService: MockConversationService(), messageService: MockMessageService(),
            messageSocket: socket, socialSocket: MockSocialSocket(), api: MockAPIClient(), syncDelta: MockSyncDeltaMuet()
        )
        try await cache.conversations.save([conversation(wire("sent", "need_help"))], for: "list")
        await engine.startSocketRelay()

        socket.messageEdited.send(try message(content: "Ça va", ["isEdited": true, "editedAt": "2026-12-23T10:02:00.000Z"]))
        try await Task.sleep(nanoseconds: 300_000_000)

        let row = await cache.conversations.load(for: "list").snapshot()?.first
        XCTAssertEqual(row?.lastMessagePreview, "Ça va")
        XCTAssertNil(row?.lastMessageBring)
    }
}
