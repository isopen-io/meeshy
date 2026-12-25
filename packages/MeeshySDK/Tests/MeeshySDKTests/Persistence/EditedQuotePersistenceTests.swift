import XCTest
import GRDB
@testable import MeeshySDK

/// #26334 — `message:edited` dit aussi ce que devient la citation : elle suit ce
/// qu'il en dit, et rien ne la rend quand le message cité est parti.
final class EditedQuotePersistenceTests: XCTestCase {

    private static let conversationId = "6ab16c0b67c87be0efa26334"
    private static let now = Date(timeIntervalSince1970: 1_798_000_000)

    private func makeSUT() throws -> (actor: MessagePersistenceActor, queue: DatabaseQueue) {
        let queue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queue)
        return (MessagePersistenceActor(dbWriter: queue, currentUserId: "u-lecteur"), queue)
    }

    private func quote(_ text: String, nature: ContentExitLaw.Nature? = nil) -> ReplyReference {
        var quote = ReplyReference(messageId: "m-cite", authorName: "Awa", previewText: text)
        quote.quotedExitNature = nature
        return quote
    }

    private func row(_ id: String, quoting quote: ReplyReference? = nil) throws -> MessageRecord {
        var row = MessageRecordFactory.make(localId: id, conversationId: Self.conversationId, senderId: "u-awa", state: .sent)
        row.serverId = id
        row.replyToId = quote?.messageId
        row.replyToJson = try quote.map { try JSONEncoder().encode($0) }
        return row
    }

    private func seed(_ rows: [MessageRecord], in queue: DatabaseQueue) async throws {
        try await queue.write { db in
            for row in rows { try row.insert(db) }
        }
    }

    private func stored(_ id: String, in queue: DatabaseQueue) async throws -> MessageRecord? {
        try await queue.read { db in try MessageRecord.fetchOne(db, key: id) }
    }

    private func edit(_ text: String, saying quote: ServedQuote, on actor: MessagePersistenceActor) async throws {
        try await actor.markEdited(localId: "m-reponse", newContent: text, editedAt: Self.now, authorship: .untouched, quote: quote)
    }

    private func written(_ row: MessageRecord?) throws -> ReplyReference? {
        try row?.replyToJson.map { try JSONDecoder().decode(ReplyReference.self, from: $0) }
    }

    // MARK: - Les trois états

    func test_edited_sayingNothingOfTheQuote_keepsIt() async throws {
        let (actor, queue) = try makeSUT()
        try await seed([row("m-reponse", quoting: quote("Code 4521"))], in: queue)

        try await edit("J'arrive à midi", saying: .untouched, on: actor)

        let after = try await stored("m-reponse", in: queue)
        XCTAssertEqual(after?.content, "J'arrive à midi")
        XCTAssertEqual(try written(after), quote("Code 4521"))
    }

    func test_edited_withTheQuoteWithdrawn_removesIt_andKeepsTheReply() async throws {
        let (actor, queue) = try makeSUT()
        try await seed([row("m-reponse", quoting: quote("Code 4521"))], in: queue)

        try await edit("J'arrive à midi", saying: .withdrawn, on: actor)

        let after = try await stored("m-reponse", in: queue)
        XCTAssertEqual(after?.content, "J'arrive à midi")
        XCTAssertNil(after?.replyToJson)
        XCTAssertEqual(after?.replyToId, "m-cite")
    }

    func test_edited_withAQuote_takesIt_andKeepsTheNatureTheFrameDoesNotSay() async throws {
        let (actor, queue) = try makeSUT()
        try await seed([row("m-reponse", quoting: quote("Code 4521", nature: .timedFlame))], in: queue)

        try await edit("J'arrive à midi", saying: .served(quote("Code 4522")), on: actor)

        let after = try await stored("m-reponse", in: queue)
        XCTAssertEqual(try written(after), quote("Code 4522", nature: .timedFlame))
    }

    // MARK: - Ce que la base sait déjà du message cité

    func test_edited_afterTheQuotedMessageLeft_doesNotGiveTheQuoteBack() async throws {
        let (actor, queue) = try makeSUT()
        var quoted = try row("m-cite")
        quoted.lifetimeSeconds = 60
        quoted.lifetimeEndsAt = Self.now
        try await seed([quoted, row("m-reponse", quoting: quote("Code 4521"))], in: queue)
        try await MessageLifetimeStore(persistence: actor).sweep(now: Self.now)

        try await edit("J'arrive à midi", saying: .served(quote("Code 4521")), on: actor)

        let after = try await stored("m-reponse", in: queue)
        XCTAssertEqual(after?.content, "J'arrive à midi")
        XCTAssertNil(after?.replyToJson)
    }

    func test_edited_afterTheQuotedMessageWasDeleted_stillSaysDeleted() async throws {
        for held in [quote("Code 4521"), nil] {
            let (actor, queue) = try makeSUT()
            var reply = try row("m-reponse", quoting: held)
            reply.replyToId = "m-cite"
            try await seed([row("m-cite"), reply], in: queue)
            try await actor.markDeleted(localId: "m-cite", deletedAt: Self.now)

            try await edit("J'arrive à midi", saying: .served(quote("Code 4521")), on: actor)

            let after = try await stored("m-reponse", in: queue)
            let kept = try XCTUnwrap(try written(after))
            XCTAssertTrue(kept.isQuotedMessageDeleted)
            XCTAssertFalse(kept.isQuotedMessageExpired)
            XCTAssertEqual(kept.previewText, "", "son texte ne revient pas")
        }
    }

    // MARK: - Une modification arrivée avant son message

    func test_edited_beforeItsMessage_itsQuoteWaitsWithIt() async throws {
        let (actor, queue) = try makeSUT()
        try await edit("J'arrive à midi", saying: .withdrawn, on: actor)

        try await actor.upsertFromAPIMessages([try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data("""
        {"id":"m-reponse","conversationId":"\(Self.conversationId)","senderId":"u-awa","content":"J'arrive",
         "messageType":"text","messageSource":"user","isEdited":false,"createdAt":"2026-12-24T10:00:00.000Z",
         "updatedAt":"2026-12-24T10:00:00.000Z","replyToId":"m-cite",
         "replyTo":{"id":"m-cite","senderId":"p-awa","content":"Code 4521","attachments":[]}}
        """.utf8))])

        let after = try await stored("m-reponse", in: queue)
        XCTAssertEqual(after?.content, "J'arrive à midi")
        XCTAssertNil(after?.replyToJson)
    }
}
