import XCTest
import GRDB
@testable import MeeshySDK

/// La COPIE d'une source éphémère (`PostService.repostPost`) survit au
/// détachement de `repostOfId` : la passerelle la dit par
/// `copiesEphemeralSource`, sans nommer l'auteur d'origine. Le drapeau voyage
/// du fil au modèle de rendu, au cache et au plateau des stories — sans quoi
/// la copie détachée passe pour une œuvre propre de celui qui a republié.
final class CopiesEphemeralSourceTests: XCTestCase {

    private let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return decoder
    }()

    private func apiPost(_ extra: String, type: String = "POST") throws -> APIPost {
        try decoder.decode(APIPost.self, from: Data("""
        {"id":"6aa868a7d5f0ce06898b8301","type":"\(type)","content":"","createdAt":"2026-12-08T10:00:00Z",
         "author":{"id":"68f33afa8ae497b2054c84e9","username":"republieur"},"media":[]\(extra)}
        """.utf8))
    }

    private let flaggedSource = #","repostOfId":"6aa868a7d5f0ce06898b8350","repostOf":{"id":"6aa868a7d5f0ce06898b8350","type":"POST","createdAt":"2026-12-08T09:00:00Z","author":{"id":"68f33afa8ae497b2054c84d7","username":"copieur"},"copiesEphemeralSource":true}"#

    func test_toFeedPost_detachedCopy_carriesTheFlag() throws {
        XCTAssertTrue(try apiPost(#","copiesEphemeralSource":true"#).toFeedPost().copiesEphemeralSource)
    }

    func test_toFeedPost_olderServerWithoutTheField_isNotACopy() throws {
        XCTAssertFalse(try apiPost("").toFeedPost().copiesEphemeralSource)
    }

    func test_toFeedPost_repostOfACopy_flagsTheRepostContent() throws {
        let post = try apiPost(flaggedSource).toFeedPost()
        XCTAssertEqual(post.repost?.copiesEphemeralSource, true)
        XCTAssertFalse(post.copiesEphemeralSource)
    }

    func test_feedPost_codableRoundTrip_keepsTheFlag_onThePostAndItsSource() throws {
        let post = try apiPost(flaggedSource + #","copiesEphemeralSource":true"#).toFeedPost()
        let decoded = try JSONDecoder().decode(FeedPost.self, from: try JSONEncoder().encode(post))
        XCTAssertTrue(decoded.copiesEphemeralSource)
        XCTAssertEqual(decoded.repost?.copiesEphemeralSource, true)
    }

    func test_toStoryGroups_detachedStoryCopy_carriesTheFlag() throws {
        let groups = [try apiPost(#","copiesEphemeralSource":true"#, type: "STORY")].toStoryGroups()
        let story = try XCTUnwrap(groups.first?.stories.first)
        XCTAssertNil(story.repostOfId)
        XCTAssertEqual(story.copiesEphemeralSource, true)
    }

    func test_storyItem_mergingTranslations_keepsTheFlag() throws {
        var story = StoryItem(id: "s1")
        story.copiesEphemeralSource = true
        XCTAssertEqual(story.mergingContentTranslation(language: "en", content: "Hi").copiesEphemeralSource, true)
    }

    // MARK: - Le repli hors ligne (`feed_posts`)

    private func makePersistence() throws -> FeedPersistenceActor {
        let dbQueue = try DatabaseQueue()
        try FeedDatabaseMigrations.runAll(on: dbQueue)
        try MessageDatabaseMigrations.runAll(on: dbQueue)
        return FeedPersistenceActor(dbWriter: dbQueue)
    }

    private func record(repostOfId: String? = nil, repostOfJson: Data? = nil,
                        copiesEphemeralSource: Bool? = false) -> PostRecord {
        PostRecord(
            id: "post_cache", authorId: "user_b", authorUsername: "b",
            authorDisplayName: "B", authorAvatarURL: nil,
            type: "POST", content: "", originalLanguage: "fr",
            visibility: "PUBLIC", likeCount: 0, commentCount: 0,
            repostCount: 0, viewCount: 0, bookmarkCount: 0, shareCount: 0,
            isLikedByMe: false, isPinned: false, isEdited: false, isQuote: false,
            moodEmoji: nil, audioUrl: nil, audioDuration: nil,
            mediaJson: nil, reactionSummaryJson: nil, repostOfJson: repostOfJson,
            mentionedUsersJson: nil, translationsJson: nil,
            createdAt: Date(), updatedAt: nil, changeVersion: 0,
            storyEffectsKnown: true,
            repostOfId: repostOfId,
            copiesEphemeralSource: copiesEphemeralSource
        )
    }

    private func cached(_ record: PostRecord) async throws -> FeedPost {
        let persistence = try makePersistence()
        try await persistence.insertPost(record)
        return try XCTUnwrap(try persistence.posts(limit: 10).first).toFeedPost()
    }

    func test_toFeedPost_cachedEnvelopeWhoseSourceWasWithdrawn_staysUnavailable() async throws {
        let post = try await cached(record(repostOfId: "6aa868a7d5f0ce06898b8350"))
        XCTAssertNil(post.repost)
        XCTAssertTrue(post.isRepostSourceUnavailable)
    }

    func test_toFeedPost_cachedEnvelopeWithItsSource_isAvailable() async throws {
        let source = try JSONEncoder().encode(try apiPost(flaggedSource).repostOf)
        let post = try await cached(record(repostOfId: "6aa868a7d5f0ce06898b8350", repostOfJson: source))
        XCTAssertFalse(post.isRepostSourceUnavailable)
        XCTAssertEqual(post.repost?.copiesEphemeralSource, true)
    }

    func test_toFeedPost_cachedDetachedCopy_staysACopy() async throws {
        let copy = try await cached(record(copiesEphemeralSource: true))
        let own = try await cached(record(copiesEphemeralSource: false))
        XCTAssertTrue(copy.copiesEphemeralSource)
        XCTAssertFalse(own.copiesEphemeralSource)
    }

    /// Une ligne écrite avant la colonne ne sait pas dire si elle copie : le
    /// doute ferme, comme pour une scène que le cache ne connaît pas.
    func test_toFeedPost_rowOlderThanTheColumn_isTreatedAsACopy() async throws {
        let older = try await cached(record(copiesEphemeralSource: nil))
        XCTAssertTrue(older.copiesEphemeralSource)
    }
}
