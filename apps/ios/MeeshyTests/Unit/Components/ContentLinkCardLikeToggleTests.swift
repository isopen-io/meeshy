import XCTest
import MeeshySDK
@testable import Meeshy

/// #21165 — le j'aime et le favori de la carte d'une publication en conversation
/// sont des commandes OPTIMISTES (planche § 7.4) : l'état bascule à l'image même,
/// le chiffre bouge d'une unité sans jamais passer sous zéro, l'envoi passe par la
/// file durable, et un refus revient à l'état d'avant.
@MainActor
final class ContentLinkCardLikeToggleTests: XCTestCase {

    private let postId = "66f0c0ffee0000000000c0de"

    private func makeEngagement(liked: Bool = false, likes: Int = 5, bookmarked: Bool = false, bookmarks: Int = 12) -> ContentLinkCardEngagement {
        ContentLinkCardEngagement(isLiked: liked, likes: likes, isBookmarked: bookmarked, bookmarks: bookmarks)
    }

    private func makeWriter(queue: MockOfflineQueue = MockOfflineQueue()) -> (ContentLinkCardEngagementWriter, MockOfflineQueue, MockFeedbackToast) {
        let toasts = MockFeedbackToast()
        let writer = ContentLinkCardEngagementWriter(queue: queue, toasts: toasts, feedCache: InertFeedCache(), bookmarks: { _, _, _ in })
        return (writer, queue, toasts)
    }

    // MARK: - La loi

    func test_togglingLike_notLiked_lightsTheRingAndAddsOne() {
        let after = makeEngagement(liked: false, likes: 5).togglingLike()

        XCTAssertTrue(after.isLiked)
        XCTAssertEqual(after.likes, 6)
    }

    func test_togglingLike_liked_atZero_neverGoesNegative() {
        let after = makeEngagement(liked: true, likes: 0).togglingLike()

        XCTAssertFalse(after.isLiked)
        XCTAssertEqual(after.likes, 0)
    }

    func test_togglingBookmark_leavesTheLikeUntouched() {
        let after = makeEngagement(liked: true, likes: 5, bookmarked: false, bookmarks: 12).togglingBookmark()

        XCTAssertTrue(after.isBookmarked)
        XCTAssertEqual(after.bookmarks, 13)
        XCTAssertTrue(after.isLiked)
        XCTAssertEqual(after.likes, 5)
    }

    func test_init_fromCard_readsTheReaderStateOfTheLinkedContent() {
        let post: APIPost = JSONStub.decode("""
        {"id":"\(postId)","type":"POST","content":"Bonjour","createdAt":"2026-11-04T09:55:10.287Z",\
        "author":{"id":"a1","username":"amani","displayName":"Amani Diallo"},\
        "viewCount":3,"likeCount":7,"commentCount":0,"bookmarkCount":2,"isBookmarkedByMe":true,"isLikedByMe":true}
        """)
        let engagement = ContentLinkCardEngagement(card: ContentCard(post: post, preferredLanguages: []))

        XCTAssertEqual(engagement, makeEngagement(liked: true, likes: 7, bookmarked: true, bookmarks: 2))
    }

    // MARK: - L'envoi

    func test_like_enqueuesTheWantedStateInTheDurableQueue() async throws {
        let (writer, queue, _) = makeWriter()

        await writer.like(postId: postId, liked: true, likes: 6, onRejected: {})

        let call = try XCTUnwrap(queue.enqueueCalls.first)
        XCTAssertEqual(call.kind, .toggleLikePost)
        let payload = try XCTUnwrap(call.payload as? ToggleLikePostPayload)
        XCTAssertEqual(payload.postId, postId)
        XCTAssertTrue(payload.liked)
    }

    func test_like_whenTheQueueRefusesTheRow_rollsBackAndSaysSoDiscreetly() async {
        let queue = MockOfflineQueue()
        queue.enqueueResult = .failure(URLError(.cannotCreateFile))
        let (writer, _, toasts) = makeWriter(queue: queue)
        var rejected = 0

        await writer.like(postId: postId, liked: true, likes: 6, onRejected: { rejected += 1 })

        XCTAssertEqual(rejected, 1)
        XCTAssertEqual(toasts.errorMessages.count, 1)
    }

    func test_like_accepted_neverRollsBack() async {
        let (writer, _, toasts) = makeWriter()
        var rejected = 0

        await writer.like(postId: postId, liked: false, likes: 4, onRejected: { rejected += 1 })

        XCTAssertEqual(rejected, 0)
        XCTAssertTrue(toasts.errorMessages.isEmpty)
    }

    func test_bookmark_goesThroughTheSingleBookmarkWriter() async {
        var written: [(Bool, String)] = []
        let writer = ContentLinkCardEngagementWriter(queue: MockOfflineQueue(), toasts: MockFeedbackToast(), feedCache: InertFeedCache(),
                                                     bookmarks: { bookmarked, id, _ in written.append((bookmarked, id)) })

        await writer.bookmark(postId: postId, bookmarked: true, onRejected: {})

        XCTAssertEqual(written.map(\.0), [true])
        XCTAssertEqual(written.map(\.1), [postId])
    }
}

/// Les copies du post en cache ne sont pas l'objet de ces témoins : rien n'est écrit.
private struct InertFeedCache: FeedCacheStoring {
    func load(for key: String) async -> CacheResult<[FeedPost]> { .empty }
    func save(_ items: [FeedPost], for key: String) async throws {}
    func savePreservingFreshness(_ items: [FeedPost], for key: String) async throws {}
    func patchEverywhere(itemId: String, mutate: @Sendable (inout FeedPost) -> Void) async {}
    func removeEverywhere(itemId: String) async {}
}
