import XCTest
import GRDB
@testable import MeeshySDK

/// **#24817 — la réaction d'un commentaire se coalesce sur son GESTE, pas sur
/// son ancre.**
///
/// L'ancre d'une ligne `.toggleLikeComment` est le `postId` : la route en a
/// besoin, et les lignes gravées avant que le payload le porte ne l'avaient
/// que là. Coalescer par l'ancre seule nommerait donc TOUS les commentaires
/// d'un post et TOUS leurs emojis : un 🤣 posé sur un commentaire écraserait
/// le 👍 posé sur un autre, et chaque geste de plus en détruirait un.
///
/// **Les témoins portent 🤣 et 👎, jamais ❤️.** Sur le cœur, le défaut de
/// `LikeSchema` rend le même verdict côté passerelle avec ou sans corps : un
/// témoin écrit sur le cœur ne peut pas tomber (leçon 261 — un témoin de rang
/// s'écrit sur un rang où les deux règles ne s'accordent pas).
final class OfflineQueueCommentReactionCoalescingTests: XCTestCase {

    private var queue: OfflineQueue { OfflineQueue.shared }
    private var pool: DatabaseQueue!

    private let post = "post-react"

    override func setUp() async throws {
        try await super.setUp()
        pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        await queue.configure(pool: pool)
        await queue.clearAll()
        try await pool.write { db in try db.execute(sql: "DELETE FROM outbox") }
    }

    override func tearDown() async throws {
        await queue.clearAll()
        try? await pool.write { db in try db.execute(sql: "DELETE FROM outbox") }
        pool = nil
        try await super.tearDown()
    }

    @discardableResult
    private func react(commentId: String, emoji: String, liked: Bool) async throws -> String {
        let cmid = ClientMutationId.generate()
        try await queue.enqueue(
            .toggleLikeComment,
            payload: ToggleLikeCommentPayload(
                clientMutationId: cmid,
                commentId: commentId,
                liked: liked,
                postId: post,
                emoji: emoji
            ),
            conversationId: post
        )
        return cmid
    }

    private func storedRows() async throws -> [ToggleLikeCommentPayload] {
        let rows = try await pool.read { db in
            try OutboxRecord
                .filter(Column("kind") == OutboxKind.toggleLikeComment.rawValue)
                .order(Column("createdAt").asc)
                .fetchAll(db)
        }
        return try rows.map { try JSONDecoder().decode(ToggleLikeCommentPayload.self, from: $0.payload) }
    }

    // MARK: - Le même geste ne s'empile pas

    func test_reactThenUnreactSameEmoji_leavesOneRowCarryingTheLatestState() async throws {
        try await react(commentId: "c1", emoji: "🤣", liked: true)
        let newest = try await react(commentId: "c1", emoji: "🤣", liked: false)

        let rows = try await storedRows()

        XCTAssertEqual(rows.count, 1, "réagir puis retirer la MÊME réaction ne doit pas empiler deux lignes qui se contredisent")
        XCTAssertEqual(rows.first?.clientMutationId, newest, "la ligne survivante est celle du geste le plus récent")
        XCTAssertEqual(rows.first?.liked, false, "l'état VOULU est celui du dernier geste")
        XCTAssertEqual(rows.first?.emoji, "🤣")
    }

    // MARK: - Deux gestes distincts gardent deux lignes

    func test_twoEmojisOnTheSameComment_keepBothRows() async throws {
        try await react(commentId: "c1", emoji: "🤣", liked: true)
        try await react(commentId: "c1", emoji: "👎", liked: true)

        let rows = try await storedRows()

        XCTAssertEqual(rows.count, 2, "deux emojis sur un même commentaire sont deux réactions, pas un état à jour")
        XCTAssertEqual(Set(rows.compactMap(\.emoji)), ["🤣", "👎"])
    }

    func test_sameEmojiOnTwoCommentsOfTheSamePost_keepBothRows() async throws {
        try await react(commentId: "c1", emoji: "🤣", liked: true)
        try await react(commentId: "c2", emoji: "🤣", liked: true)

        let rows = try await storedRows()

        XCTAssertEqual(rows.count, 2, "l'ancre est le postId : sans discriminant de payload, la seconde réaction aurait écrasé la première")
        XCTAssertEqual(Set(rows.map(\.commentId)), ["c1", "c2"])
    }

    // MARK: - La portée elle-même

    func test_coalescingScope_forCommentReaction_discriminatesOnCommentAndEmoji() {
        XCTAssertEqual(
            OutboxMutationRules.coalescingScope(kind: .toggleLikeComment),
            .anchorAndPayloadKeys(["commentId", "emoji"])
        )
    }

    /// La portée des genres que ce lot ne touche pas reste celle d'avant :
    /// `coalescingScope` PROJETTE `coalescesByAnchor`, elle ne la remplace pas.
    func test_coalescingScope_projectsTheAnchorRuleForEveryOtherKind() {
        XCTAssertEqual(OutboxMutationRules.coalescingScope(kind: .markAsRead), .anchor)
        XCTAssertEqual(OutboxMutationRules.coalescingScope(kind: .toggleBookmarkPost), .anchor)
        XCTAssertEqual(OutboxMutationRules.coalescingScope(kind: .markStoryViewed), .anchor)
        XCTAssertEqual(OutboxMutationRules.coalescingScope(kind: .toggleLikePost), OutboxMutationRules.CoalescingScope.none)
    }
}

/// **La charge d'une réaction de commentaire est DURABLE, donc son décodage
/// doit survivre à la mise à jour qui l'enrichit** (#24817).
final class ToggleLikeCommentPayloadLegacyDecodeTests: XCTestCase {

    /// Une ligne gravée avant #24817 ne porte ni `postId` ni `emoji`. Elle doit
    /// se décoder — sinon la mise à jour perdrait des mutations en attente — et
    /// rendre le cœur, qui était alors le SEUL geste possible.
    func test_decode_rowWrittenBeforeTheFields_fallsBackToTheHeartAndNoPostId() throws {
        let legacy = try JSONSerialization.data(withJSONObject: [
            "clientMutationId": "cmid_tlc_legacy",
            "commentId": "c-legacy",
            "liked": true,
        ])

        let decoded = try JSONDecoder().decode(ToggleLikeCommentPayload.self, from: legacy)

        XCTAssertNil(decoded.postId, "le postId d'une telle ligne n'est que dans l'ancre")
        XCTAssertNil(decoded.emoji)
        XCTAssertEqual(decoded.servedEmoji, ToggleLikeCommentPayload.legacyEmoji,
                       "le repli est RENDU pour être écrit sur le fil, jamais laissé au défaut de la passerelle")
    }

    func test_servedEmoji_forARowThatNamesItsEmoji_isThatEmoji() {
        let payload = ToggleLikeCommentPayload(
            clientMutationId: "cmid_tlc_new",
            commentId: "c-new",
            liked: true,
            postId: "p-new",
            emoji: "👎"
        )

        XCTAssertEqual(payload.servedEmoji, "👎")
    }
}
