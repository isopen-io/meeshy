import XCTest
import MeeshySDK
@testable import Meeshy

/// #19365 — l'index mémoire des posts du fil : ce que le cache du fil a servi ou gardé se relit SANS attendre, par
/// lecteur, borné, et vidé à la déconnexion.
@MainActor
final class FeedPostIndexTests: XCTestCase {

    @MainActor
    final class Viewer {
        var id: String? = "viewer-a"
    }

    private func makeSUT() -> (index: FeedPostIndex, viewer: Viewer) {
        let viewer = Viewer()
        return (FeedPostIndex(viewerId: { viewer.id }), viewer)
    }

    private func makePost(id: String = "p1", likes: Int = 1) -> FeedPost {
        FeedPost(id: id, author: "Amani", authorId: "a1", content: "Salut", likes: likes)
    }

    func test_post_unknown_isNil() {
        let sut = makeSUT()

        XCTAssertNil(sut.index.post(id: "p1"))
    }

    func test_record_thenPost_returnsTheFeedsCopy() {
        let sut = makeSUT()

        sut.index.record([makePost(likes: 4)])

        XCTAssertEqual(sut.index.post(id: "p1")?.likes, 4)
    }

    func test_record_servedCache_holdsItsPosts() {
        let sut = makeSUT()

        sut.index.record(.stale([makePost(id: "p1"), makePost(id: "p2")], age: 120))

        XCTAssertNotNil(sut.index.post(id: "p1"))
        XCTAssertNotNil(sut.index.post(id: "p2"))
    }

    func test_record_expiredCache_holdsNothing() {
        let sut = makeSUT()

        sut.index.record(CacheResult<[FeedPost]>.expired)

        XCTAssertNil(sut.index.post(id: "p1"), "un fil expiré ne s'affiche pas : sa carte non plus")
    }

    func test_record_newerCopy_replacesTheOlder() {
        let sut = makeSUT()
        sut.index.record([makePost(likes: 1)])

        sut.index.record([makePost(likes: 9)])

        XCTAssertEqual(sut.index.post(id: "p1")?.likes, 9)
    }

    func test_post_anotherViewer_neverReadsTheFirstViewersFeed() {
        let sut = makeSUT()
        sut.index.record([makePost()])

        sut.viewer.id = "viewer-b"

        XCTAssertNil(sut.index.post(id: "p1"), "le fil d'un compte ne se sert jamais à un autre")
    }

    func test_record_beyondCapacity_dropsTheOldest() {
        let sut = makeSUT()

        sut.index.record((0...FeedPostIndex.capacity).map { makePost(id: "p\($0)") })

        XCTAssertNil(sut.index.post(id: "p0"), "la mémoire est bornée")
        XCTAssertNotNil(sut.index.post(id: "p\(FeedPostIndex.capacity)"))
    }

    func test_patch_rewritesTheHeldCopy() {
        let sut = makeSUT()
        sut.index.record([makePost(likes: 1)])

        sut.index.patch(id: "p1") {
            $0.isLiked = true
            $0.likes = 2
        }

        XCTAssertEqual(sut.index.post(id: "p1")?.likes, 2)
        XCTAssertEqual(sut.index.post(id: "p1")?.isLiked, true)
    }

    func test_remove_forgetsThePost() {
        let sut = makeSUT()
        sut.index.record([makePost()])

        sut.index.remove(id: "p1")

        XCTAssertNil(sut.index.post(id: "p1"))
    }

    func test_removeAll_forgetsEverything() {
        let sut = makeSUT()
        sut.index.record([makePost(id: "p1"), makePost(id: "p2")])

        sut.index.removeAll()

        XCTAssertNil(sut.index.post(id: "p1"))
        XCTAssertNil(sut.index.post(id: "p2"))
    }
}
