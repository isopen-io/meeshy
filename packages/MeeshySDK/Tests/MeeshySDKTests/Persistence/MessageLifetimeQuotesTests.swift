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
        XCTAssertEqual(undeclared?.content, "Test message", "rien ne dit que c'était une flamme : la réponse reste")
        XCTAssertNil(undeclared?.replyToJson)
    }

    /// Fil ouvert, un même `message:expired` se traite deux fois : au second passage, la base ne tient plus le message.
    func test_messageExpired_ofAnUnknownLifetime_announcedTwice_keepsTheReply() async throws {
        let (actor, queue) = try makeSUT()
        try await seed([message("m-cite"), reply("m-reponse", to: "m-cite", nature: nil)], in: queue)

        for _ in 0..<2 { try await announceExpired("m-cite", to: actor) }

        let left = try await stored("m-cite", in: queue)
        XCTAssertNil(left)
        let answer = try await stored("m-reponse", in: queue)
        XCTAssertEqual(answer?.content, "Test message")
        XCTAssertNil(answer?.replyToJson)
    }

    /// Une réponse annoncée après sa flamme meurt de la flamme : ce qui la cite part avec elle (#10433).
    func test_messageExpired_ofAReplyWhoseFlameDied_isNotItsLifetime() async throws {
        let (actor, queue) = try makeSUT()
        var toTheFlame = try reply("m-reponse", to: "m-flamme")
        toTheFlame.lifetimeSeconds = 3_600
        var quote = ReplyReference(messageId: "m-flamme", authorName: "Awa", previewText: "Code 4521")
        quote.quotedExitNature = .timedFlame
        quote.quotedExpiresAt = Self.now.addingTimeInterval(-1)
        toTheFlame.replyToJson = try JSONEncoder().encode(quote)
        try await seed([toTheFlame, reply("m-suite", to: "m-reponse")], in: queue)

        try await announceExpired("m-reponse", to: actor)

        let answer = try await stored("m-reponse", in: queue)
        XCTAssertNil(answer)
        let followUp = try await stored("m-suite", in: queue)
        XCTAssertNil(followUp)
    }

    // MARK: - Supprimé par son auteur, avant l'heure

    func test_deletedByItsAuthor_beforeTheEnd_isSaidDeleted_untilTheMessageLeaves() async throws {
        let (actor, queue) = try makeSUT()
        try await seed([message("m-cite", lifetime: 3_600, endsAt: Self.now), reply("m-reponse", to: "m-cite")], in: queue)

        try await actor.markDeleted(localId: "m-cite", deletedAt: Self.now.addingTimeInterval(-60))

        let sealed = try await quote(of: "m-reponse", in: queue)
        XCTAssertEqual(sealed?.isQuotedMessageDeleted, true)
        XCTAssertEqual(sealed?.isQuotedMessageExpired, false, "supprimé, jamais expiré")
        XCTAssertEqual(sealed?.previewText, "")

        try await MessageLifetimeStore(persistence: actor).sweep(now: Self.now)

        let afterwards = try await stored("m-reponse", in: queue)
        XCTAssertEqual(afterwards?.content, "Test message")
        XCTAssertNil(afterwards?.replyToJson)
    }

    func test_deletedByItsAuthor_withoutALifetime_changesNothing() async throws {
        let (actor, queue) = try makeSUT()
        try await seed([message("m-ancien"), reply("m-reponse", to: "m-ancien")], in: queue)

        try await actor.markDeleted(localId: "m-ancien", deletedAt: Self.now)

        let sealed = try await quote(of: "m-reponse", in: queue)
        XCTAssertEqual(sealed?.isQuotedMessageDeleted, true)
    }

    // MARK: - Une réponse servie après coup

    /// `quote` : la clé `replyTo` telle qu'elle voyage, ou rien quand la charge la tait.
    private func payload(_ id: String, quoting quoted: String, quote: String) throws -> APIMessage {
        try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data("""
        {"id":"\(id)","conversationId":"\(Self.conversationId)","senderId":"u-awa","content":"J'arrive",
         "messageType":"text","messageSource":"user","isEdited":false,"replyToId":"\(quoted)",
         "createdAt":"2026-12-24T10:00:00.000Z","updatedAt":"2026-12-24T10:00:00.000Z"\(quote)}
        """.utf8))
    }

    private func served(_ id: String, quoting quoted: String, extra: String = "") throws -> APIMessage {
        try payload(id, quoting: quoted, quote: #","replyTo":{"id":"\#(quoted)","senderId":"p-awa","content":"Code 4521","attachments":[]\#(extra)}"#)
    }

    /// Le message cité est au bout de sa durée de vie : la passerelle garde `replyToId` et sert `replyTo: null`.
    private func servedAfterTheEnd(_ id: String, quoting quoted: String) throws -> APIMessage {
        try payload(id, quoting: quoted, quote: #","replyTo":null"#)
    }

    private static let ordinary = #","effectFlags":0"#
    private static let sealing = #","deletedAt":"2026-12-24T09:00:00.000Z","expiresAt":"2026-12-24T09:00:00.000Z""#

    func test_aQuoteServedAsGone_isNoQuote_onTheWireAndInTheBase() async throws {
        let (actor, queue) = try makeSUT()
        let api = try servedAfterTheEnd("m-reponse", quoting: "m-cite")

        XCTAssertNil(api.toMessage(currentUserId: "u-lecteur", preferredLanguages: ["fr"]).replyTo)
        try await actor.upsertFromAPIMessages([api])

        let kept = try await stored("m-reponse", in: queue)
        XCTAssertEqual(kept?.content, "J'arrive")
        XCTAssertNil(kept?.replyToJson)
        XCTAssertEqual(kept?.replyToId, "m-cite")
    }

    func test_aQuoteServedAsGone_takesAwayTheOneAlreadyWritten() async throws {
        let (actor, queue) = try makeSUT()
        try await actor.upsertFromAPIMessages([served("m-reponse", quoting: "m-cite")])
        let before = try await quote(of: "m-reponse", in: queue)
        XCTAssertEqual(before?.previewText, "Code 4521")

        try await actor.upsertFromAPIMessages([servedAfterTheEnd("m-reponse", quoting: "m-cite")])

        let after = try await stored("m-reponse", in: queue)
        XCTAssertNil(after?.replyToJson)
        XCTAssertEqual(after?.content, "J'arrive")
    }

    func test_aPayloadThatSaysNothingOfTheQuote_keepsTheOneAlreadyWritten() async throws {
        let (actor, queue) = try makeSUT()
        try await actor.upsertFromAPIMessages([served("m-reponse", quoting: "m-cite")])

        try await actor.upsertFromAPIMessages([payload("m-reponse", quoting: "m-cite", quote: "")])

        let kept = try await quote(of: "m-reponse", in: queue)
        XCTAssertEqual(kept?.previewText, "Code 4521")
    }

    /// La forme scellée (`deletedAt` et `expiresAt`) est celle d'une flamme finie, avec ou sans sa marque.
    func test_aSealedFlame_keepsItsSeal() async throws {
        let (actor, queue) = try makeSUT()
        for mark in ["", #","ephemeralDuration":30"#, #","effectFlags":1"#, #","isViewOnce":true"#] {
            let api = try served("m-reponse", quoting: "m-flamme", extra: Self.sealing + mark)
            XCTAssertEqual(api.toMessage(currentUserId: "u-lecteur", preferredLanguages: ["fr"]).replyTo?.isQuotedMessageExpired, true, mark)
            try await actor.upsertFromAPIMessages([api])
            let kept = try await quote(of: "m-reponse", in: queue)
            XCTAssertEqual(kept?.isQuotedMessageExpired, true, mark)
        }
    }

    func test_aReplyServedAfterItsQuotedMessageLeft_hasNoQuote() async throws {
        let (actor, queue) = try makeSUT()
        var deleted = message("m-supprime", lifetime: 3_600)
        deleted.deletedAt = Self.now
        try await seed([message("m-echu", lifetime: 60, endsAt: Date().addingTimeInterval(-1)), deleted, message("m-vivant", lifetime: 3_600)], in: queue)

        try await actor.upsertFromAPIMessages([
            served("m-1", quoting: "m-echu"), served("m-2", quoting: "m-supprime"), served("m-3", quoting: "m-vivant")
        ])

        let first = try await stored("m-1", in: queue)
        XCTAssertNotNil(first)
        XCTAssertNil(first?.replyToJson)
        let second = try await quote(of: "m-2", in: queue)
        XCTAssertEqual(second?.isQuotedMessageDeleted, true, "supprimé avant l'heure : cela se dit encore")
        let third = try await quote(of: "m-3", in: queue)
        XCTAssertEqual(third?.previewText, "Code 4521")
    }

    // MARK: - Une relecture ne la rend pas

    /// Le serveur sert `null` dès la fin ; une page partie avant elle peut encore porter la citation.
    func test_readAgainAfterTheEnd_theReplyKeepsItsText_andItsQuoteDoesNotComeBack() async throws {
        for (heldHere, mark) in [(true, ""), (true, Self.ordinary), (false, ""), (false, Self.ordinary)] {
            let (actor, queue) = try makeSUT()
            let label = "cité tenu ici : \(heldHere), nature servie : \(!mark.isEmpty)"
            if heldHere { try await seed([message("m-cite", lifetime: 3_600)], in: queue) }
            try await actor.upsertFromAPIMessages([served("m-reponse", quoting: "m-cite", extra: mark)])

            try await announceExpired("m-cite", to: actor)

            for reread in try [
                servedAfterTheEnd("m-reponse", quoting: "m-cite"), payload("m-reponse", quoting: "m-cite", quote: ""),
                served("m-reponse", quoting: "m-cite", extra: mark)
            ] {
                try await actor.upsertFromAPIMessages([reread])
                let kept = try await stored("m-reponse", in: queue)
                XCTAssertEqual(kept?.content, "J'arrive", label)
                XCTAssertNil(kept?.replyToJson, label)
            }
        }
    }

    func test_readAgainAfterTheSweep_theQuoteDoesNotComeBack() async throws {
        let (actor, queue) = try makeSUT()
        try await seed([message("m-cite", lifetime: 60, endsAt: Self.now), reply("m-reponse", to: "m-cite")], in: queue)
        try await MessageLifetimeStore(persistence: actor).sweep(now: Self.now)

        try await actor.upsertFromAPIMessages([served("m-reponse", quoting: "m-cite"), served("m-tardive", quoting: "m-cite")])

        for id in ["m-reponse", "m-tardive"] {
            let kept = try await stored(id, in: queue)
            XCTAssertNotNil(kept, id)
            XCTAssertNil(kept?.replyToJson, id)
        }
    }
}
