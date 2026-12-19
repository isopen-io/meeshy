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

    // MARK: - Ce que les fils retirent ou corrigent s'y reporte

    private static let serverPostId = "665f1c2e9b1d4a00feed1365"
    private static let profileUserId = "feed-post-index-profile"

    private func makeFeed(index: FeedPostIndex) -> FeedViewModel {
        FeedViewModel(api: MockAPIClientForApp(), socialSocket: MockSocialSocket(), postService: MockPostService(),
                      languageProvider: MockLanguageProvider(preferredLanguages: []), offlineQueue: MockOfflineQueue(),
                      feedCache: SharedFeedCache(index: index))
    }

    private func makeLoadedProfile(index: FeedPostIndex,
                                   postService: MockPostService = MockPostService()) async -> ProfileUserPostsViewModel {
        let cacheKey = "user:\(Self.profileUserId)"
        await CacheCoordinator.shared.feed.invalidate(for: cacheKey)
        try? await CacheCoordinator.shared.feed.save([makePost(id: Self.serverPostId)], for: cacheKey)
        let profile = ProfileUserPostsViewModel(userId: Self.profileUserId, postService: postService,
                                                userService: MockUserService(),
                                                languageProvider: MockLanguageProvider(preferredLanguages: []),
                                                socialSocket: MockSocialSocket(), feedCache: SharedFeedCache(index: index))
        await profile.loadInitial()
        return profile
    }

    func test_deletePost_fromTheFeed_forgetsThePost() async {
        let sut = makeSUT()
        sut.index.record([makePost(id: Self.serverPostId)])
        let feed = makeFeed(index: sut.index)

        await feed.deletePost(Self.serverPostId)

        XCTAssertNil(sut.index.post(id: Self.serverPostId), "une carte n'amorce jamais un post que son auteur a supprimé")
    }

    func test_deletePost_fromTheProfile_forgetsThePost() async {
        let sut = makeSUT()
        let profile = await makeLoadedProfile(index: sut.index)
        sut.index.record([makePost(id: Self.serverPostId)])

        await profile.deletePost(Self.serverPostId)

        XCTAssertNil(sut.index.post(id: Self.serverPostId))
    }

    func test_updatePost_fromTheProfile_rewritesTheHeldCopy() async {
        let sut = makeSUT()
        let postService = MockPostService()
        postService.createResult = .success(JSONStub.decode("""
        {"id":"\(Self.serverPostId)","type":"POST","content":"Édité","createdAt":"2026-11-04T09:55:10.287Z",\
        "author":{"id":"a1","username":"amani"}}
        """))
        let profile = await makeLoadedProfile(index: sut.index, postService: postService)
        sut.index.record([makePost(id: Self.serverPostId)])

        await profile.updatePost(Self.serverPostId, content: "Édité")

        XCTAssertEqual(sut.index.post(id: Self.serverPostId)?.content, "Édité", "la carte d'un post modifié montre le texte modifié")
    }
}
