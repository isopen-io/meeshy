import XCTest
import GRDB
@testable import MeeshySDK

/// #26334 — la durée de vie d'un message traverse la base locale : c'est elle
/// que le fil relit, donc c'est là que l'échéance doit tenir, hors ligne compris.
final class MessageLifetimePersistenceTests: XCTestCase {

    private static let conversationId = "6ab16c0b67c87be0efa26334"
    private static let messageId = "6ab37099918d1dc340026334"
    private static let peer = "6a9e11d7c2b84f0193ac55e1"
    private static let reader = "6a9e11d7c2b84f0193ac55e2"

    private func makeSUT() throws -> (actor: MessagePersistenceActor, queue: DatabaseQueue) {
        let queue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queue)
        return (MessagePersistenceActor(dbWriter: queue, currentUserId: Self.reader), queue)
    }

    private func decode(_ json: String) throws -> APIMessage {
        try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data(json.utf8))
    }

    private func payload(
        sender: String = peer, content: String = "Rendez-vous à midi", source: String = "user", type: String = "text",
        updatedAt: String = "2026-12-24T10:00:00.000Z", extra: String = ""
    ) throws -> APIMessage {
        try decode("""
        {"id":"\(Self.messageId)","conversationId":"\(Self.conversationId)","senderId":"\(sender)",
         "content":"\(content)","messageType":"\(type)","messageSource":"\(source)","isEdited":false,
         "createdAt":"2026-12-24T10:00:00.000Z","updatedAt":"\(updatedAt)"\(extra)}
        """)
    }

    private func message(in actor: MessagePersistenceActor) throws -> MeeshyMessage {
        try XCTUnwrap(try actor.messages(for: Self.conversationId, limit: 5).first).toMessage(currentUserId: Self.reader)
    }

    // MARK: - La charge

    func test_decode_readsTheDurationAndItsDeadline() throws {
        let api = try payload(extra: #","lifetimeSeconds":3600,"lifetimeEndsAt":"2026-12-24T11:00:00.000Z""#)

        XCTAssertEqual(api.lifetime?.seconds, 3_600)
        XCTAssertEqual(api.lifetime?.endsAt, WireDate.date(from: "2026-12-24T11:00:00.000Z"))
        XCTAssertNil(api.expiresAt, "la durée de vie n'est pas la flamme")
    }

    func test_decode_awaitedDeadline_keepsTheDuration() throws {
        let api = try payload(extra: #","lifetimeSeconds":3600,"lifetimeEndsAt":null"#)

        XCTAssertEqual(api.lifetime, ServedMessageLifetime(seconds: 3_600, endsAt: nil))
    }

    func test_decode_anOldMessage_hasNoLifetime() throws {
        XCTAssertNil(try payload().lifetime)
        XCTAssertNil(try payload(extra: #","lifetimeSeconds":null,"lifetimeEndsAt":null"#).lifetime)
        XCTAssertNil(try payload(extra: #","lifetimeSeconds":"3600""#).lifetime, "une forme inattendue ne fait pas tomber le message")
    }

    // MARK: - La base

    func test_upsert_servedDeadline_comesBackFromTheDatabase() async throws {
        let (actor, _) = try makeSUT()
        try await actor.upsertFromAPIMessages([payload(extra: #","lifetimeSeconds":3600,"lifetimeEndsAt":"2026-12-24T11:00:00.000Z""#)])

        let stored = try message(in: actor)
        XCTAssertEqual(stored.lifetime?.seconds, 3_600)
        XCTAssertEqual(stored.leavesAt, WireDate.date(from: "2026-12-24T11:00:00.000Z"))
        XCTAssertNil(stored.expiresAt)
    }

    func test_upsert_awaitedDeadlineOfAReceivedMessage_countsFromHere() async throws {
        let (actor, _) = try makeSUT()
        let before = Date()
        try await actor.upsertFromAPIMessages([payload(extra: #","lifetimeSeconds":3600,"lifetimeEndsAt":null"#)])

        let leavesAt = try XCTUnwrap(try message(in: actor).leavesAt)
        XCTAssertEqual(leavesAt.timeIntervalSince(before), 3_600, accuracy: 30)
    }

    func test_upsert_awaitedDeadlineServedAgain_keepsTheCount() async throws {
        let (actor, queue) = try makeSUT()
        let api = try payload(extra: #","lifetimeSeconds":3600,"lifetimeEndsAt":null"#)
        try await actor.upsertFromAPIMessages([api])
        let counted = Date(timeIntervalSince1970: 1_798_000_000)
        try await queue.write { db in try db.execute(sql: "UPDATE messages SET lifetimeEndsAt = ?", arguments: [counted]) }

        try await actor.upsertFromAPIMessages([api])

        XCTAssertEqual(try message(in: actor).leavesAt, counted)
    }

    /// L'autre peut taire ses accusés : l'auteur attend la date servie, il ne l'estime jamais depuis la réception.
    func test_upsert_myAwaitedMessage_neverEstimatesItsEnd() async throws {
        let (actor, _) = try makeSUT()
        let received = #","lifetimeSeconds":3600,"deliveredToAllAt":"2026-12-24T12:00:00.000Z","lifetimeEndsAt":"#
        try await actor.upsertFromAPIMessages([payload(sender: Self.reader, extra: received + "null")])
        XCTAssertNil(try actor.messages(for: Self.conversationId, limit: 5).first?.leavesAt)
        XCTAssertNil(try message(in: actor).leavesAt)

        try await actor.upsertFromAPIMessages([payload(sender: Self.reader, extra: received + #""2026-12-24T13:00:00.000Z""#)])
        XCTAssertEqual(try message(in: actor).leavesAt, WireDate.date(from: "2026-12-24T13:00:00.000Z"))
    }

    func test_upsert_servedDeadline_replacesTheCount() async throws {
        let (actor, _) = try makeSUT()
        try await actor.upsertFromAPIMessages([payload(extra: #","lifetimeSeconds":3600,"lifetimeEndsAt":null"#)])

        try await actor.upsertFromAPIMessages([payload(extra: #","lifetimeSeconds":3600,"lifetimeEndsAt":"2026-12-24T11:00:00.000Z""#)])

        XCTAssertEqual(try message(in: actor).leavesAt, WireDate.date(from: "2026-12-24T11:00:00.000Z"))
    }

    func test_upsert_aPayloadThatSaysNothing_keepsTheLifetime() async throws {
        let (actor, _) = try makeSUT()
        try await actor.upsertFromAPIMessages([payload(extra: #","lifetimeSeconds":3600,"lifetimeEndsAt":"2026-12-24T11:00:00.000Z""#)])

        try await actor.upsertFromAPIMessages([payload(content: "Rendez-vous à une heure", updatedAt: "2026-12-24T10:05:00.000Z")])

        XCTAssertEqual(try message(in: actor).content, "Rendez-vous à une heure")
        XCTAssertEqual(try message(in: actor).lifetime?.seconds, 3_600)
    }

    /// Une modification ressert le message sans sa date : elle n'efface pas celle que l'appareil tient.
    func test_upsert_anEditedMessage_servedWithoutItsDate_keepsIt() async throws {
        let (actor, _) = try makeSUT()
        try await actor.upsertFromAPIMessages([payload(extra: #","lifetimeSeconds":3600,"lifetimeEndsAt":"2026-12-24T11:00:00.000Z""#)])

        try await actor.upsertFromAPIMessages([payload(
            content: "Rendez-vous à une heure", updatedAt: "2026-12-24T10:05:00.000Z", extra: #","lifetimeSeconds":3600,"lifetimeEndsAt":null"#)])

        XCTAssertEqual(try message(in: actor).leavesAt, WireDate.date(from: "2026-12-24T11:00:00.000Z"))
    }

    func test_reconcileBatch_fromTheCache_keepsTheLifetimeAndTheNotice() async throws {
        let (actor, queue) = try makeSUT()
        await actor.start()
        let ends = Date(timeIntervalSince1970: 1_798_000_000)
        let notice = ThreadNotice.background(.init(actor: .init(participantId: "p-awa", displayName: "Awa"), change: .set))
        await actor.bufferIncoming([
            MessagePersistenceActor.IncomingMessageData(
                id: Self.messageId, conversationId: Self.conversationId, senderId: Self.peer, content: "repli",
                createdAt: Date(timeIntervalSince1970: 1_797_000_000), computedState: .delivered,
                messageSource: "system", messageType: "system",
                lifetime: ServedMessageLifetime(seconds: 3_600, endsAt: ends), threadNotice: notice
            )
        ])

        let stored = try await bufferedMessage(in: queue)
        XCTAssertEqual(stored.leavesAt, ends)
        XCTAssertEqual(stored.threadNotice, notice)
    }

    /// Hors ligne, le cache peut être seul à connaître un message : sans décompte ici, il ne partirait jamais.
    func test_reconcileBatch_awaitedDeadlineOfAReceivedMessage_countsFromHere() async throws {
        let (actor, queue) = try makeSUT()
        await actor.start()
        let before = Date()
        await actor.bufferIncoming([
            MessagePersistenceActor.IncomingMessageData(
                id: Self.messageId, conversationId: Self.conversationId, senderId: Self.peer, content: "Rendez-vous à midi",
                createdAt: Date(timeIntervalSince1970: 1_797_000_000), computedState: .delivered,
                lifetime: ServedMessageLifetime(seconds: 3_600, endsAt: nil)
            )
        ])

        let stored = try await bufferedMessage(in: queue)
        let leavesAt = try XCTUnwrap(stored.leavesAt)
        XCTAssertEqual(leavesAt.timeIntervalSince(before), 3_600, accuracy: 30)
    }

    /// L'écriture du lot est différée : la ligne se relit jusqu'à paraître.
    private func bufferedMessage(in queue: DatabaseQueue) async throws -> MeeshyMessage {
        let limit = Date().addingTimeInterval(3)
        var row: MessageRecord?
        while row == nil, Date() < limit {
            row = try await queue.read { db in try MessageRecord.fetchOne(db, key: Self.messageId) }
            if row == nil { try await Task.sleep(nanoseconds: 20_000_000) }
        }
        return try XCTUnwrap(row).toMessage(currentUserId: Self.reader)
    }

    // MARK: - Les avis du fil

    private func trace(count: Int, at updatedAt: String, extra: String = "") throws -> APIMessage {
        try payload(
            content: "Awa a épié la conversation", source: "system", type: "system", updatedAt: updatedAt,
            extra: #","metadata":{"kind":"conversation-trace","actor":{"participantId":"p-awa","displayName":"Awa","isAnonymous":false},"action":"peek","count":\#(count)}"# + extra
        )
    }

    func test_threadNotice_survivesTheDatabaseAndTheCache() async throws {
        let (actor, _) = try makeSUT()
        try await actor.upsertFromAPIMessages([trace(count: 2, at: "2026-12-24T10:00:00.000Z")])

        let stored = try message(in: actor)
        guard case .trace(let trace)? = stored.threadNotice else { return XCTFail("l'avis est perdu") }
        XCTAssertEqual(trace.action, .peek)
        XCTAssertEqual(trace.count, 2)
        let cached = try JSONDecoder().decode(MeeshyMessage.self, from: JSONEncoder().encode(stored))
        XCTAssertEqual(cached.threadNotice, stored.threadNotice)
        XCTAssertEqual(cached.lifetime, stored.lifetime)
    }

    func test_rewrittenNotice_changesTheLineInPlace_withoutBeingEdited() async throws {
        let (actor, _) = try makeSUT()
        try await actor.upsertFromAPIMessages([trace(count: 2, at: "2026-12-24T10:00:00.000Z")])
        let before = try message(in: actor)

        try await actor.upsertFromAPIMessages([trace(count: 3, at: "2026-12-24T10:20:00.000Z", extra: #","editedAt":"2026-12-24T10:20:00.000Z""#)])

        let after = try message(in: actor)
        guard case .trace(let trace)? = after.threadNotice else { return XCTFail("l'avis est perdu") }
        XCTAssertEqual(trace.count, 3)
        XCTAssertEqual(after.createdAt, before.createdAt, "la ligne garde sa place")
        XCTAssertFalse(after.isEdited)
    }

    func test_rewrittenNotice_adoptsTheLifetimeOfTheMoment() async throws {
        let (actor, _) = try makeSUT()
        try await actor.upsertFromAPIMessages([
            trace(count: 2, at: "2026-12-24T10:00:00.000Z", extra: #","lifetimeSeconds":3600,"lifetimeEndsAt":"2026-12-24T11:00:00.000Z""#)
        ])

        try await actor.upsertFromAPIMessages([
            trace(count: 3, at: "2026-12-24T10:20:00.000Z", extra: #","lifetimeSeconds":null,"lifetimeEndsAt":null"#)
        ])

        XCTAssertNil(try message(in: actor).lifetime, "la durée retirée pendant que la ligne vivait")
    }

    private static let dated = #","lifetimeSeconds":3600,"lifetimeEndsAt":"2026-12-24T11:00:00.000Z""#

    /// La même version resservie sans sa date (« en attente », ou « tu n'as pas à le savoir ») garde la sienne.
    func test_systemLine_servedAgainUnchanged_keepsItsDate() async throws {
        let (actor, _) = try makeSUT()
        try await actor.upsertFromAPIMessages([trace(count: 2, at: "2026-12-24T10:00:00.000Z", extra: Self.dated)])

        try await actor.upsertFromAPIMessages([
            trace(count: 2, at: "2026-12-24T10:00:00.000Z", extra: #","lifetimeSeconds":null,"lifetimeEndsAt":null"#)
        ])

        XCTAssertEqual(try message(in: actor).leavesAt, WireDate.date(from: "2026-12-24T11:00:00.000Z"))
    }

    // MARK: - La bulle d'un appel

    private func call(at updatedAt: String, extra: String) throws -> APIMessage {
        try payload(content: "Appel vidéo", source: "system", type: "system", updatedAt: updatedAt, extra: extra)
    }

    private func rewrite(_ actor: MessagePersistenceActor, lifetime: ServedMessageLifetime?, at version: String) async throws {
        try await actor.applyCallNoticeUpdate(
            localId: Self.messageId, content: "Appel vidéo terminé", callSummaryJson: nil, lifetime: lifetime,
            serverUpdatedAt: try XCTUnwrap(WireDate.date(from: version)))
    }

    func test_callBubble_rewritten_adoptsTheLifetimeOfTheMoment() async throws {
        let (actor, _) = try makeSUT()
        try await actor.upsertFromAPIMessages([call(at: "2026-12-24T10:00:00.000Z", extra: Self.dated)])

        try await rewrite(actor, lifetime: ServedMessageLifetime(seconds: 3_600, endsAt: nil), at: "2026-12-24T10:20:00.000Z")
        let restarted = try XCTUnwrap(try actor.messages(for: Self.conversationId, limit: 5).first)
        XCTAssertEqual(restarted.content, "Appel vidéo terminé")
        XCTAssertEqual(restarted.lifetimeSeconds, 3_600)
        XCTAssertNil(restarted.lifetimeEndsAt, "elle repart pour une durée")

        try await rewrite(actor, lifetime: nil, at: "2026-12-24T10:21:00.000Z")
        XCTAssertNil(try actor.messages(for: Self.conversationId, limit: 5).first?.lifetimeSeconds)
    }

    /// Conversation ouverte, la même version passe deux fois ; la date a pu être servie entre-temps.
    func test_callBubble_theSameVersionTwice_keepsTheDateServedInBetween() async throws {
        let (actor, _) = try makeSUT()
        let version = "2026-12-24T10:20:00.000Z"
        try await actor.upsertFromAPIMessages([call(at: version, extra: Self.dated)])

        try await rewrite(actor, lifetime: nil, at: version)

        XCTAssertEqual(try message(in: actor).leavesAt, WireDate.date(from: "2026-12-24T11:00:00.000Z"))
    }
}
