import XCTest
import GRDB
@testable import MeeshySDK

/// Le repli hors ligne rendait la scène d'un autre comme une publication de
/// médias simple : `feed_posts` ne gardait pas `storyEffects`. Ce qui exige
/// une PREUVE de simplicité (le Kernel d'un spectateur) lisait l'absence de
/// scène comme une preuve.
final class PostRecordStoryEffectsTests: XCTestCase {

    private func makeRecord(storyEffectsJson: Data? = nil, storyEffectsKnown: Bool? = nil) -> PostRecord {
        PostRecord(
            id: "post_scene", authorId: "user_1", authorUsername: "alice",
            authorDisplayName: "Alice", authorAvatarURL: nil,
            type: "POST", content: "", originalLanguage: "fr",
            visibility: "PUBLIC", likeCount: 0, commentCount: 0,
            repostCount: 0, viewCount: 0, bookmarkCount: 0, shareCount: 0,
            isLikedByMe: false, isPinned: false, isEdited: false, isQuote: false,
            moodEmoji: nil, audioUrl: nil, audioDuration: nil,
            mediaJson: nil, reactionSummaryJson: nil, repostOfJson: nil,
            mentionedUsersJson: nil, translationsJson: nil,
            createdAt: Date(), updatedAt: nil, changeVersion: 0,
            storyEffectsJson: storyEffectsJson, storyEffectsKnown: storyEffectsKnown
        )
    }

    private func makePersistence() throws -> FeedPersistenceActor {
        let dbQueue = try DatabaseQueue()
        try FeedDatabaseMigrations.runAll(on: dbQueue)
        try MessageDatabaseMigrations.runAll(on: dbQueue)
        return FeedPersistenceActor(dbWriter: dbQueue)
    }

    private func cached(_ record: PostRecord) async throws -> FeedPost {
        let persistence = try makePersistence()
        try await persistence.insertPost(record)
        return try XCTUnwrap(try persistence.posts(limit: 10).first).toFeedPost()
    }

    func test_theScene_survivesTheCache() async throws {
        var effects = StoryEffects()
        effects.background = "#112233"
        let post = try await cached(makeRecord(storyEffectsJson: try JSONEncoder().encode(effects), storyEffectsKnown: true))
        XCTAssertEqual(post.storyEffects?.background, "#112233")
        XCTAssertFalse(post.storyEffectsUndecodable)
    }

    func test_aServedPostWithoutScene_isProvedPlain() async throws {
        let post = try await cached(makeRecord(storyEffectsKnown: true))
        XCTAssertNil(post.storyEffects)
        XCTAssertFalse(post.storyEffectsUndecodable)
    }

    /// Une ligne antérieure à la colonne, ou une scène servie que ce client
    /// n'a pas su lire : l'absence ne prouve rien.
    func test_aRowThatCannotTell_isNeverProvedPlain() async throws {
        let older = try await cached(makeRecord())
        XCTAssertTrue(older.storyEffectsUndecodable)
        let unreadable = try await cached(makeRecord(storyEffectsKnown: false))
        XCTAssertTrue(unreadable.storyEffectsUndecodable)
    }

    func test_anUnreadableScene_survivesTheFeedPostRoundTrip() throws {
        var post = FeedPost(id: "p1", author: "alice", authorId: "a1", content: "", timestamp: Date())
        post.storyEffectsUndecodable = true
        let decoded = try JSONDecoder().decode(FeedPost.self, from: try JSONEncoder().encode(post))
        XCTAssertTrue(decoded.storyEffectsUndecodable)
        let plain = FeedPost(id: "p2", author: "alice", authorId: "a1", content: "", timestamp: Date())
        XCTAssertFalse(try JSONDecoder().decode(FeedPost.self, from: try JSONEncoder().encode(plain)).storyEffectsUndecodable)
    }

    func test_aSceneThisClientCannotDecode_isMarkedUnreadable_notPlain() throws {
        let json = Data("""
        {"id":"p1","author":"alice","authorId":"a1","content":"","timestamp":0,"likes":0,"isLiked":false,"comments":[],"commentCount":0,"isQuote":false,"media":[],
         "storyEffects":{"background":42}}
        """.utf8)
        let decoded = try JSONDecoder().decode(FeedPost.self, from: json)
        XCTAssertNil(decoded.storyEffects)
        XCTAssertTrue(decoded.storyEffectsUndecodable)
    }
}
