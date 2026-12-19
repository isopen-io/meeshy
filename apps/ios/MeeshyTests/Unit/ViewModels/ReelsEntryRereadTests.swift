import XCTest
import Combine
@testable import Meeshy
import MeeshySDK

/// #22630 — un réel ouvert depuis n'importe quelle porte s'affiche AUSSITÔT sur
/// ce que l'appelant tenait (cache du fil, profil, favoris, recherche, porte),
/// puis le lecteur relit le réel d'entrée en silence : compteur et état de
/// mon j'aime, marque-page, vues. Un échec garde ce qu'on avait ; une action
/// en file hors ligne n'est pas défaite par la relecture.
@MainActor
final class ReelsEntryRereadTests: XCTestCase {

    private func makeSUT(
        served: Result<APIPost, Error>,
        pending: FeedPendingEngagement = FeedPendingEngagement(likes: [:], bookmarks: [:])
    ) -> (sut: ReelsViewModel, service: MockPostService) {
        let service = MockPostService()
        service.getPostResult = served
        let sut = ReelsViewModel(
            service: service,
            cache: MockReelFeedCache(),
            postDeletedEvents: PassthroughSubject<String, Never>().eraseToAnyPublisher(),
            pendingEngagement: { pending }
        )
        return (sut, service)
    }

    private static func cachedReel(id: String, likes: Int = 3, liked: Bool = false) -> FeedPost {
        var reel = FeedPost(id: id, author: "alice", authorId: "a1", type: "REEL", content: "reel")
        reel.likes = likes
        reel.isLiked = liked
        return reel
    }

    private static func servedReel(
        id: String,
        likeCount: Int,
        likedByMe: Bool,
        bookmarkCount: Int = 0,
        bookmarkedByMe: Bool = false,
        viewCount: Int = 0
    ) -> APIPost {
        JSONStub.decode("""
        {"id":"\(id)","type":"REEL","content":"reel","createdAt":"2026-01-15T12:00:00.000Z",
         "author":{"id":"a1","username":"alice"},
         "likeCount":\(likeCount),"isLikedByMe":\(likedByMe),
         "bookmarkCount":\(bookmarkCount),"isBookmarkedByMe":\(bookmarkedByMe),
         "viewCount":\(viewCount)}
        """)
    }

    func test_seed_opensOnTheSeedAtOnce_thenServesTheRereadEngagement() async {
        let (sut, service) = makeSUT(served: .success(Self.servedReel(
            id: "r1", likeCount: 42, likedByMe: true, bookmarkCount: 7, bookmarkedByMe: true, viewCount: 900
        )))

        sut.seed(posts: [Self.cachedReel(id: "r1", likes: 3, liked: false)], startId: "r1")

        XCTAssertEqual(sut.currentId, "r1")
        XCTAssertEqual(sut.reels.first.map { sut.likeCount($0) }, 3)
        XCTAssertFalse(sut.isLiked("r1"))

        await sut.awaitEntryReread()

        XCTAssertEqual(service.lastGetPostId, "r1")
        let reel = sut.reels.first
        XCTAssertEqual(reel.map { sut.likeCount($0) }, 42)
        XCTAssertTrue(sut.isLiked("r1"))
        XCTAssertEqual(reel.map { sut.bookmarkCount($0) }, 7)
        XCTAssertTrue(sut.isBookmarked("r1"))
        XCTAssertEqual(reel?.viewCount, 900)
    }

    func test_rereadServingAnUnlike_dropsTheStaleLikeOfTheSeed() async {
        let (sut, _) = makeSUT(served: .success(Self.servedReel(id: "r1", likeCount: 4, likedByMe: false)))

        sut.seed(posts: [Self.cachedReel(id: "r1", likes: 5, liked: true)], startId: "r1")
        XCTAssertTrue(sut.isLiked("r1"))

        await sut.awaitEntryReread()

        XCTAssertFalse(sut.isLiked("r1"))
        XCTAssertEqual(sut.reels.first.map { sut.likeCount($0) }, 4)
    }

    func test_rereadFailure_keepsTheSeedAsItWas() async {
        let (sut, _) = makeSUT(served: .failure(URLError(.notConnectedToInternet)))

        sut.seed(posts: [Self.cachedReel(id: "r1", likes: 3, liked: true)], startId: "r1")
        await sut.awaitEntryReread()

        XCTAssertEqual(sut.reels.map(\.id), ["r1"])
        XCTAssertEqual(sut.reels.first.map { sut.likeCount($0) }, 3)
        XCTAssertTrue(sut.isLiked("r1"))
        XCTAssertNil(sut.loadFailure)
    }

    func test_pendingOfflineLike_isNotUndoneByTheReread() async {
        let (sut, _) = makeSUT(
            served: .success(Self.servedReel(id: "r1", likeCount: 10, likedByMe: false)),
            pending: FeedPendingEngagement(likes: ["r1": true], bookmarks: ["r1": true])
        )

        sut.seed(posts: [Self.cachedReel(id: "r1", likes: 11, liked: true)], startId: "r1")
        await sut.awaitEntryReread()

        XCTAssertTrue(sut.isLiked("r1"))
        XCTAssertEqual(sut.reels.first.map { sut.likeCount($0) }, 11)
        XCTAssertTrue(sut.isBookmarked("r1"))
    }

    func test_rereadServingAnotherPostOrANonReel_changesNothing() async {
        let (sut, _) = makeSUT(served: .success(JSONStub.decode("""
        {"id":"r1","type":"POST","content":"x","createdAt":"2026-01-15T12:00:00.000Z",
         "author":{"id":"a1","username":"alice"},"likeCount":99,"isLikedByMe":true}
        """)))

        sut.seed(posts: [Self.cachedReel(id: "r1", likes: 3, liked: false)], startId: "r1")
        await sut.awaitEntryReread()

        XCTAssertEqual(sut.reels.first.map { sut.likeCount($0) }, 3)
        XCTAssertFalse(sut.isLiked("r1"))
    }
}
