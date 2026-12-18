import XCTest
import GRDB
@testable import MeeshySDK

/// **Les j'aime encore EN ROUTE, avec leur emoji** (#22635).
///
/// Une story relue pendant qu'une réaction attend son envoi recevrait l'état
/// d'AVANT le geste. La file dit ce qui est encore en route — le sens ET
/// l'emoji, car une réaction de story n'est pas toujours un cœur — pour que la
/// version servie le garde par-dessus.
final class PendingLikesEnRouteTests: XCTestCase {

    private var pool: DatabaseQueue!

    override func setUp() async throws {
        pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
    }

    override func tearDown() async throws {
        pool = nil
    }

    private static func record(_ payload: ToggleLikePostPayload, status: OutboxStatus = .pending,
                               at seconds: TimeInterval = 1_760_000_000) throws -> OutboxRecord {
        OutboxRecord(kind: .toggleLikePost, conversationId: payload.postId, clientMessageId: payload.clientMutationId,
                     payload: try JSONEncoder().encode(payload), status: status,
                     createdAt: Date(timeIntervalSince1970: seconds))
    }

    func test_pendingLikes_servesTheDirectionAndTheEmoji_ofRowsStillEnRoute() async throws {
        let rows = [
            try Self.record(ToggleLikePostPayload(clientMutationId: "m1", postId: "attente", liked: true, emoji: "😂")),
            try Self.record(ToggleLikePostPayload(clientMutationId: "m2", postId: "envol", liked: false), status: .inflight),
            try Self.record(ToggleLikePostPayload(clientMutationId: "m3", postId: "echec", liked: true), status: .failed),
            try Self.record(ToggleLikePostPayload(clientMutationId: "m4", postId: "refuse", liked: true), status: .exhausted),
        ]
        try await pool.write { db in try rows.forEach { try $0.insert(db) } }

        let pending = await FeedPersistenceActor(dbWriter: pool).pendingLikes()

        XCTAssertEqual(Set(pending.keys), ["attente", "envol", "echec"],
                       "un j'aime refusé pour de bon ne se repose pas : son retour arrière a déjà eu lieu")
        XCTAssertEqual(pending["attente"]?.liked, true)
        XCTAssertEqual(pending["attente"]?.emoji, "😂")
        XCTAssertEqual(pending["envol"]?.liked, false)
        XCTAssertNil(pending["echec"]?.emoji)
    }

    func test_pendingLikes_theLatestGestureOfAStoryWins() async throws {
        let rows = [
            try Self.record(ToggleLikePostPayload(clientMutationId: "tard", postId: "s", liked: true, emoji: "🔥"),
                            at: 1_760_000_100),
            try Self.record(ToggleLikePostPayload(clientMutationId: "tot", postId: "s", liked: false),
                            at: 1_760_000_000),
        ]
        try await pool.write { db in try rows.forEach { try $0.insert(db) } }

        let pending = await FeedPersistenceActor(dbWriter: pool).pendingLikes()

        XCTAssertEqual(pending["s"]?.liked, true)
        XCTAssertEqual(pending["s"]?.emoji, "🔥")
    }
}
