import XCTest
import GRDB
@testable import MeeshySDK

/// #26334 — une réponse RESTE quand la durée de vie emporte ce qu'elle cite :
/// elle perd sa citation, elle n'est ni brûlée ni marquée « expiré ». La flamme,
/// elle, garde sa loi (#10433) : ses réponses partent avec elle.
final class MessageLifetimeQuotesTests: XCTestCase {

    private static let conversationId = "6ab16c0b67c87be0efa26334"
    private static let now = Date(timeIntervalSince1970: 1_798_000_000)

    private func makeSUT() throws -> (actor: MessagePersistenceActor, queue: DatabaseQueue) {
        let queue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queue)
        return (MessagePersistenceActor(dbWriter: queue, currentUserId: "u-lecteur"), queue)
    }

    private struct NoLedger: EphemeralReceiptRecording {
        func firstReception(of messageId: String) -> Date? { nil }
        func noteReception(of messageId: String, at date: Date) -> Date { date }
        func destruction(of messageId: String) -> Date? { nil }
        func noteDestruction(of messageId: String, at date: Date) {}
    }

    private func message(_ id: String, lifetime: Int? = nil, endsAt: Date? = nil, flags: MessageEffectFlags = []) -> MessageRecord {
        var row = MessageRecordFactory.make(localId: id, conversationId: Self.conversationId, senderId: "u-awa", state: .sent)
        row.serverId = id
        row.lifetimeSeconds = lifetime
        row.lifetimeEndsAt = endsAt
        row.effectFlags = flags.rawValue
        return row
    }

    private func reply(_ id: String, to quoted: String, nature: ContentExitLaw.Nature? = .ordinary) throws -> MessageRecord {
        var quote = ReplyReference(messageId: quoted, authorName: "Awa", previewText: "Code 4521")
        quote.quotedExitNature = nature
        var row = message(id)
        row.replyToId = quoted
        row.replyToJson = try JSONEncoder().encode(quote)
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

    private func quote(of id: String, in queue: DatabaseQueue) async throws -> ReplyReference? {
        try await stored(id, in: queue)?.toMessage(currentUserId: "u-lecteur").replyTo
    }

    /// Ce que l'app fait d'un `message:expired`.
    private func announceExpired(_ id: String, to actor: MessagePersistenceActor) async throws {
        try await actor.markDeleted(localId: id, deletedAt: Self.now, expired: true)
        try await actor.purgeQuoteCascade(fromDead: [id], ledger: NoLedger(), now: Self.now)
    }

    // MARK: - À l'échéance

    func test_sweep_theReplyStays_withoutItsQuote() async throws {
        let (actor, queue) = try makeSUT()
        try await seed([message("m-cite", lifetime: 60, endsAt: Self.now), reply("m-reponse", to: "m-cite")], in: queue)

        try await MessageLifetimeStore(persistence: actor).sweep(now: Self.now)

        let answer = try await stored("m-reponse", in: queue)
        XCTAssertEqual(answer?.content, "Test message")
        XCTAssertNil(answer?.replyToJson)
        XCTAssertEqual(answer?.replyToId, "m-cite", "le clair d'une réponse chiffrée se rattache par cet identifiant")
    }

    func test_sweep_theReplyIsRedrawn() async throws {
        let (actor, queue) = try makeSUT()
        try await seed([message("m-cite", lifetime: 60, endsAt: Self.now), reply("m-reponse", to: "m-cite")], in: queue)
        let before = try await stored("m-reponse", in: queue)

        try await MessageLifetimeStore(persistence: actor).sweep(now: Self.now)

        let after = try await stored("m-reponse", in: queue)
        XCTAssertGreaterThan(try XCTUnwrap(after).changeVersion, try XCTUnwrap(before).changeVersion)
    }

    // MARK: - Annoncé avant l'heure

    func test_messageExpired_ofALifetimeMessage_keepsTheReply_withoutItsQuote() async throws {
        let (actor, queue) = try makeSUT()
        try await seed([
            message("m-cite", lifetime: 3_600), reply("m-reponse", to: "m-cite"), reply("m-suite", to: "m-reponse")
        ], in: queue)

        try await announceExpired("m-cite", to: actor)

        let answer = try await stored("m-reponse", in: queue)
        XCTAssertNotNil(answer)
        XCTAssertNil(answer?.replyToJson)
        let followUp = try await quote(of: "m-suite", in: queue)
        XCTAssertEqual(followUp?.previewText, "Code 4521", "la réponse à la réponse ne perd rien")
    }

    func test_messageExpired_ofAFlame_stillTakesItsReply() async throws {
        let (actor, queue) = try makeSUT()
        try await seed([
            message("m-flamme", lifetime: 3_600, flags: [.ephemeral]), reply("m-reponse", to: "m-flamme", nature: .timedFlame)
        ], in: queue)

        try await announceExpired("m-flamme", to: actor)

        let answer = try await stored("m-reponse", in: queue)
        XCTAssertNil(answer)
    }

    /// Le cité est le plus souvent hors de la fenêtre que l'appareil garde : seule
    /// sa citation dit encore s'il était une flamme.
    func test_messageExpired_ofAMessageThisDeviceNoLongerHolds_asksTheQuote() async throws {
        let (actor, queue) = try makeSUT()
        try await seed([
            reply("m-ordinaire", to: "m-absent"),
            reply("m-de-flamme", to: "m-flamme", nature: .timedFlame),
            reply("m-sans-nature", to: "m-inconnu", nature: nil)
        ], in: queue)

        for id in ["m-absent", "m-flamme", "m-inconnu"] { try await announceExpired(id, to: actor) }

        let ordinary = try await stored("m-ordinaire", in: queue)
        XCTAssertNotNil(ordinary)
        XCTAssertNil(ordinary?.replyToJson)
        let ofAFlame = try await stored("m-de-flamme", in: queue)
        XCTAssertNil(ofAFlame)
        let undeclared = try await stored("m-sans-nature", in: queue)
        XCTAssertNil(undeclared, "une nature jamais déclarée reste celle d'une flamme, comme avant")
    }

    func test_deletedForEveryone_ofALifetimeMessage_leavesNoTombstoneInTheReply() async throws {
        let (actor, queue) = try makeSUT()
        try await seed([
            message("m-cite", lifetime: 3_600), reply("m-reponse", to: "m-cite"),
            message("m-ancien"), reply("m-reponse-2", to: "m-ancien")
        ], in: queue)

        try await actor.markDeleted(localId: "m-cite", deletedAt: Self.now)
        try await actor.markDeleted(localId: "m-ancien", deletedAt: Self.now)

        let withdrawn = try await quote(of: "m-reponse", in: queue)
        XCTAssertNil(withdrawn)
        let sealed = try await quote(of: "m-reponse-2", in: queue)
        XCTAssertEqual(sealed?.isQuotedMessageDeleted, true, "sans durée de vie, rien ne change")
    }

    // MARK: - Une réponse servie après coup

    private func served(_ id: String, quoting quoted: String, extra: String = "") throws -> APIMessage {
        try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data("""
        {"id":"\(id)","conversationId":"\(Self.conversationId)","senderId":"u-awa","content":"J'arrive",
         "messageType":"text","messageSource":"user","isEdited":false,"replyToId":"\(quoted)",
         "createdAt":"2026-12-24T10:00:00.000Z","updatedAt":"2026-12-24T10:00:00.000Z",
         "replyTo":{"id":"\(quoted)","senderId":"p-awa","content":"","attachments":[]\(extra)}}
        """.utf8))
    }

    private static let sealing = #","deletedAt":"2026-12-24T09:00:00.000Z","expiresAt":"2026-12-24T09:00:00.000Z""#

    func test_aSealedQuoteWithoutFlameMark_isNoQuote_onTheWireAndInTheBase() async throws {
        let (actor, queue) = try makeSUT()
        let api = try served("m-reponse", quoting: "m-cite", extra: Self.sealing)

        XCTAssertNil(api.toMessage(currentUserId: "u-lecteur", preferredLanguages: ["fr"]).replyTo)
        try await actor.upsertFromAPIMessages([api])

        let kept = try await stored("m-reponse", in: queue)
        XCTAssertNotNil(kept)
        XCTAssertNil(kept?.replyToJson)
    }

    func test_aSealedQuote_takesAwayTheOneAlreadyWritten() async throws {
        let (actor, queue) = try makeSUT()
        try await actor.upsertFromAPIMessages([served("m-reponse", quoting: "m-cite")])
        let before = try await quote(of: "m-reponse", in: queue)
        XCTAssertNotNil(before)

        try await actor.upsertFromAPIMessages([served("m-reponse", quoting: "m-cite", extra: Self.sealing)])

        let after = try await quote(of: "m-reponse", in: queue)
        XCTAssertNil(after)
    }

    func test_aSealedFlame_keepsItsSeal() async throws {
        let (actor, queue) = try makeSUT()
        for mark in [#","ephemeralDuration":30"#, #","effectFlags":1"#] {
            let api = try served("m-reponse", quoting: "m-flamme", extra: Self.sealing + mark)
            XCTAssertEqual(api.toMessage(currentUserId: "u-lecteur", preferredLanguages: ["fr"]).replyTo?.isQuotedMessageExpired, true, mark)
            try await actor.upsertFromAPIMessages([api])
            let kept = try await quote(of: "m-reponse", in: queue)
            XCTAssertEqual(kept?.isQuotedMessageExpired, true, mark)
        }
    }

    func test_aSealedViewOnce_wasTakenByItsLifetime_andIsNoQuote() throws {
        let api = try served("m-reponse", quoting: "m-oeil", extra: Self.sealing + #","isViewOnce":true"#)

        XCTAssertNil(api.toMessage(currentUserId: "u-lecteur", preferredLanguages: ["fr"]).replyTo)
    }

    func test_aReplyServedAfterItsQuotedMessageLeft_hasNoQuote() async throws {
        let (actor, queue) = try makeSUT()
        var withdrawn = message("m-retire", lifetime: 3_600)
        withdrawn.deletedAt = Self.now
        try await seed([message("m-echu", lifetime: 60, endsAt: Date().addingTimeInterval(-1)), withdrawn, message("m-vivant", lifetime: 3_600)], in: queue)

        try await actor.upsertFromAPIMessages([
            served("m-1", quoting: "m-echu"), served("m-2", quoting: "m-retire"), served("m-3", quoting: "m-vivant")
        ])

        let first = try await quote(of: "m-1", in: queue)
        XCTAssertNil(first)
        let second = try await quote(of: "m-2", in: queue)
        XCTAssertNil(second)
        let third = try await quote(of: "m-3", in: queue)
        XCTAssertNotNil(third)
    }
}
