import XCTest
@testable import Meeshy
import MeeshySDK

/// #16878 — l'onglet « Publications » du détail d'une communauté lit enfin ses
/// publications : cache d'abord, revalidation silencieuse, page suivante par
/// curseur, et un état dessiné pour le chargement, le vide, l'échec et le
/// hors-ligne.
@MainActor
final class CommunityPostsViewModelTests: XCTestCase {

    // MARK: - Fabriques

    private func makeSUT(
        communityId: String = "c1",
        service: MockPostService = MockPostService(),
        cache: InMemoryFeedPostsCache = InMemoryFeedPostsCache(),
        socket: MockSocialSocket = MockSocialSocket()
    ) -> (sut: CommunityPostsViewModel, service: MockPostService, cache: InMemoryFeedPostsCache) {
        let sut = CommunityPostsViewModel(
            communityId: communityId,
            service: service,
            socialSocket: socket,
            languageProvider: MockLanguageProvider(preferredLanguages: ["fr"]),
            cacheProvider: { cache }
        )
        return (sut, service, cache)
    }

    private static func page(
        _ ids: [String],
        nextCursor: String? = nil
    ) -> PaginatedAPIResponse<[APIPost]> {
        let items = ids.map { id in
            #"{"id":"\#(id)","type":"POST","content":"Bonjour \#(id)","createdAt":"2026-11-01T00:00:00.000Z","likeCount":0,"commentCount":0,"author":{"id":"a1","username":"alice"}}"#
        }
        let pagination = nextCursor.map { #"{"nextCursor":"\#($0)","hasMore":true,"limit":20}"# } ?? "null"
        return JSONStub.decode(#"{"success":true,"data":[\#(items.joined(separator: ","))],"pagination":\#(pagination),"error":null}"#)
    }

    private static func cachedPosts(_ ids: [String]) -> [FeedPost] {
        page(ids).data.map { $0.toFeedPost(preferredLanguages: ["fr"]) }
    }

    // MARK: - Arrivées en direct (#20683)

    private static func arrival(
        id: String,
        communityId: String? = "c1",
        visibility: String = "COMMUNITY",
        type: String = "POST",
        cmid: String? = nil
    ) -> SocketPostCreatedData {
        let community = communityId.map { #""communityId":"\#($0)","# } ?? ""
        return SocketPostCreatedData(post: JSONStub.decode(
            #"{"id":"\#(id)","type":"\#(type)","visibility":"\#(visibility)",\#(community)"content":"neuf","createdAt":"2026-11-02T00:00:00.000Z","author":{"id":"a2","username":"bob"}}"#
        ), clientMutationId: cmid)
    }

    func test_postCreated_inThisCommunity_entersAtTheTop_andIsCached() async throws {
        let socket = MockSocialSocket()
        let (sut, service, cache) = makeSUT(socket: socket)
        service.getCommunityPostsResultsQueue = [.success(Self.page(["p1"]))]
        await sut.load()

        socket.postCreated.send(Self.arrival(id: "neuf"))
        socket.postCreated.send(Self.arrival(id: "public", visibility: "PUBLIC"))

        try await waitForCondition { sut.posts.count == 3 }
        XCTAssertEqual(sut.posts.map(\.id), ["public", "neuf", "p1"])
        XCTAssertEqual(socket.subscribeFeedCallCount, 1, "la feed room du lecteur, où part post:created")
        let key = CommunityPostsViewModel.cacheKey(communityId: "c1")
        var attempts = 0
        while await cache.stored(for: key)?.count != 3, attempts < 50 {
            attempts += 1
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        let stored = await cache.stored(for: key)
        XCTAssertEqual(stored?.map(\.id), ["public", "neuf", "p1"])
    }

    func test_postCreated_replayed_orReconcilingTheAuthorsCard_neverDoubles() async throws {
        let socket = MockSocialSocket()
        let (sut, service, _) = makeSUT(socket: socket)
        service.getCommunityPostsResultsQueue = [.success(Self.page(["cmid_abc", "p1"]))]
        await sut.load()

        socket.postCreated.send(Self.arrival(id: "serveur", cmid: "cmid_abc"))
        socket.postCreated.send(Self.arrival(id: "serveur", cmid: "cmid_abc"))

        try await waitForCondition { sut.posts.first?.id == "serveur" }
        XCTAssertEqual(sut.posts.map(\.id), ["serveur", "p1"])
    }

    func test_postCreated_elsewhere_orOutsideWhatTheTabServes_staysOut() async throws {
        let socket = MockSocialSocket()
        let (sut, service, _) = makeSUT(socket: socket)
        service.getCommunityPostsResultsQueue = [.success(Self.page(["p1"]))]
        await sut.load()

        socket.postCreated.send(Self.arrival(id: "ailleurs", communityId: "c2"))
        socket.postCreated.send(Self.arrival(id: "sans", communityId: nil))
        socket.postCreated.send(Self.arrival(id: "amis", visibility: "FRIENDS"))
        socket.postCreated.send(Self.arrival(id: "story", type: "STORY"))
        socket.postCreated.send(Self.arrival(id: "temoin"))

        try await waitForCondition { sut.posts.first?.id == "temoin" }
        XCTAssertEqual(sut.posts.map(\.id), ["temoin", "p1"])
    }

    // MARK: - Carte optimiste dès l'envoi (#21510)

    private static func pendingCard(_ cmid: String) -> FeedPost {
        FeedPost(id: cmid, author: "Moi", authorId: "me", type: "POST", content: "en route")
    }

    func test_followPending_paintsThePublishersCardAtTheTop_beforeAnySocketEcho() async {
        let (sut, service, _) = makeSUT()
        service.getCommunityPostsResultsQueue = [.success(Self.page(["p1"]))]
        await sut.load()
        let cmid = ClientMutationId.generate()

        sut.followPending([Self.pendingCard(cmid)])

        XCTAssertEqual(sut.posts.map(\.id), [cmid, "p1"])
        XCTAssertEqual(sut.phase, .loaded)
    }

    func test_followPending_onAnEmptyOfflineTab_showsTheCard() async {
        let (sut, service, _) = makeSUT()
        service.getCommunityPostsResultsQueue = [.failure(URLError(.notConnectedToInternet))]
        await sut.load()
        XCTAssertEqual(sut.phase, .offline)
        let cmid = ClientMutationId.generate()

        sut.followPending([Self.pendingCard(cmid)])

        XCTAssertEqual(sut.posts.map(\.id), [cmid])
        XCTAssertEqual(sut.phase, .loaded)
    }

    func test_followPending_whenThePublisherWithdrawsTheCard_theTabDropsIt() async {
        let (sut, service, _) = makeSUT()
        service.getCommunityPostsResultsQueue = [.success(Self.page(["p1"]))]
        await sut.load()
        let cmid = ClientMutationId.generate()
        sut.followPending([Self.pendingCard(cmid)])

        sut.followPending([])

        XCTAssertEqual(sut.posts.map(\.id), ["p1"])
    }

    func test_followPending_afterTheEchoReconciledTheCard_neverDoublesIt() async throws {
        let socket = MockSocialSocket()
        let (sut, service, _) = makeSUT(socket: socket)
        service.getCommunityPostsResultsQueue = [.success(Self.page(["p1"]))]
        await sut.load()
        let cmid = ClientMutationId.generate()
        sut.followPending([Self.pendingCard(cmid)])

        socket.postCreated.send(Self.arrival(id: "serveur", cmid: cmid))
        try await waitForCondition { sut.posts.first?.id == "serveur" }
        let other = ClientMutationId.generate()
        sut.followPending([Self.pendingCard(other), Self.pendingCard(cmid)])

        XCTAssertEqual(sut.posts.map(\.id), [other, "serveur", "p1"])
    }

    func test_followPending_ignoresCardsThatAreNotPending() async {
        let (sut, service, _) = makeSUT()
        service.getCommunityPostsResultsQueue = [.success(Self.page(["p1"]))]
        await sut.load()

        sut.followPending([Self.pendingCard("p-du-fil")])

        XCTAssertEqual(sut.posts.map(\.id), ["p1"])
    }

    func test_refresh_keepsThePendingCardOnTop_andTheCacheNeverStoresIt() async {
        let (sut, service, cache) = makeSUT()
        service.getCommunityPostsResultsQueue = [
            .success(Self.page(["p1"])),
            .success(Self.page(["p2", "p1"]))
        ]
        await sut.load()
        let cmid = ClientMutationId.generate()
        sut.followPending([Self.pendingCard(cmid)])

        await sut.refresh()

        XCTAssertEqual(sut.posts.map(\.id), [cmid, "p2", "p1"])
        let stored = await cache.stored(for: CommunityPostsViewModel.cacheKey(communityId: "c1"))
        XCTAssertEqual(stored?.map(\.id), ["p2", "p1"])
    }

    // MARK: - Cache vide : le réseau, puis le cache

    func test_load_emptyCache_fetchesTheCommunityFirstPage_andCachesIt() async {
        let (sut, service, cache) = makeSUT(communityId: "c42")
        service.getCommunityPostsResultsQueue = [.success(Self.page(["p1", "p2"], nextCursor: "k2"))]

        await sut.load()

        XCTAssertEqual(service.lastGetCommunityPostsCommunityId, "c42")
        XCTAssertNil(service.lastGetCommunityPostsCursor)
        XCTAssertEqual(sut.posts.map(\.id), ["p1", "p2"])
        XCTAssertEqual(sut.phase, .loaded)
        XCTAssertTrue(sut.hasMore)
        let stored = await cache.stored(for: CommunityPostsViewModel.cacheKey(communityId: "c42"))
        XCTAssertEqual(stored?.map(\.id), ["p1", "p2"])
    }

    func test_load_emptyServerPage_isLoadedAndEmpty_notFailed() async {
        let (sut, service, _) = makeSUT()
        service.getCommunityPostsResultsQueue = [.success(Self.page([]))]

        await sut.load()

        XCTAssertTrue(sut.posts.isEmpty)
        XCTAssertEqual(sut.phase, .loaded)
        XCTAssertFalse(sut.hasMore)
    }

    // MARK: - Cache d'abord

    func test_load_freshCache_servesItWithoutTheNetwork() async {
        let cache = InMemoryFeedPostsCache(
            seed: [CommunityPostsViewModel.cacheKey(communityId: "c1"): Self.cachedPosts(["p1"])],
            freshness: .fresh
        )
        let (sut, service, _) = makeSUT(cache: cache)

        await sut.load()

        XCTAssertEqual(sut.posts.map(\.id), ["p1"])
        XCTAssertEqual(sut.phase, .loaded)
        XCTAssertEqual(service.getCommunityPostsCallCount, 0)
    }

    func test_load_staleCache_isReplacedByTheRevalidatedPage() async {
        let cache = InMemoryFeedPostsCache(
            seed: [CommunityPostsViewModel.cacheKey(communityId: "c1"): Self.cachedPosts(["old"])],
            freshness: .stale
        )
        let (sut, service, _) = makeSUT(cache: cache)
        service.getCommunityPostsResultsQueue = [.success(Self.page(["new1", "new2"]))]

        await sut.load()

        XCTAssertEqual(service.getCommunityPostsCallCount, 1)
        XCTAssertEqual(sut.posts.map(\.id), ["new1", "new2"])
        XCTAssertEqual(sut.phase, .loaded)
    }

    func test_load_staleCache_networkFailure_keepsTheCachedPosts_withoutAnError() async {
        let cache = InMemoryFeedPostsCache(
            seed: [CommunityPostsViewModel.cacheKey(communityId: "c1"): Self.cachedPosts(["p1"])],
            freshness: .stale
        )
        let (sut, service, _) = makeSUT(cache: cache)
        service.getCommunityPostsResultsQueue = [.failure(URLError(.notConnectedToInternet))]

        await sut.load()

        XCTAssertEqual(sut.posts.map(\.id), ["p1"])
        XCTAssertEqual(sut.phase, .loaded)
    }

    func test_load_expiredCache_offline_paintsTheLastKnownPosts() async {
        let cache = InMemoryFeedPostsCache(
            seed: [CommunityPostsViewModel.cacheKey(communityId: "c1"): Self.cachedPosts(["p1"])],
            freshness: .expired
        )
        let (sut, service, _) = makeSUT(cache: cache)
        service.getCommunityPostsResultsQueue = [.failure(URLError(.notConnectedToInternet))]

        await sut.load()

        XCTAssertEqual(sut.posts.map(\.id), ["p1"])
        XCTAssertEqual(sut.phase, .loaded)
    }

    // MARK: - Échec et hors-ligne sur un cache vide

    func test_load_emptyCache_offline_saysOffline() async {
        let (sut, service, _) = makeSUT()
        service.getCommunityPostsResultsQueue = [.failure(URLError(.notConnectedToInternet))]

        await sut.load()

        XCTAssertTrue(sut.posts.isEmpty)
        XCTAssertEqual(sut.phase, .offline)
    }

    func test_load_emptyCache_serverError_saysFailed() async {
        let (sut, service, _) = makeSUT()
        service.getCommunityPostsResultsQueue = [.failure(APIError.serverError(500, nil))]

        await sut.load()

        XCTAssertTrue(sut.posts.isEmpty)
        XCTAssertEqual(sut.phase, .failed)
    }

    func test_retryAfterFailure_loadsThePage() async {
        let (sut, service, _) = makeSUT()
        service.getCommunityPostsResultsQueue = [
            .failure(APIError.serverError(500, nil)),
            .success(Self.page(["p1"]))
        ]

        await sut.load()
        await sut.refresh()

        XCTAssertEqual(sut.posts.map(\.id), ["p1"])
        XCTAssertEqual(sut.phase, .loaded)
    }

    // MARK: - Page suivante

    func test_loadMore_followsTheCursor_andDropsDuplicates() async {
        let (sut, service, _) = makeSUT()
        service.getCommunityPostsResultsQueue = [
            .success(Self.page(["p1", "p2"], nextCursor: "k2")),
            .success(Self.page(["p2", "p3"]))
        ]

        await sut.load()
        await sut.loadMore()

        XCTAssertEqual(service.lastGetCommunityPostsCursor, "k2")
        XCTAssertEqual(sut.posts.map(\.id), ["p1", "p2", "p3"])
        XCTAssertFalse(sut.hasMore)
    }

    func test_loadMore_withoutMorePages_doesNothing() async {
        let (sut, service, _) = makeSUT()
        service.getCommunityPostsResultsQueue = [.success(Self.page(["p1"]))]

        await sut.load()
        await sut.loadMore()

        XCTAssertEqual(service.getCommunityPostsCallCount, 1)
    }

    // MARK: - Gestes de la carte : optimistes, retour arrière à l'échec

    func test_toggleLike_isOptimistic_andRollsBackOnFailure() async {
        let (sut, service, _) = makeSUT()
        service.getCommunityPostsResultsQueue = [.success(Self.page(["p1"]))]
        await sut.load()
        service.likeResult = .failure(APIError.serverError(500, nil))

        await sut.toggleLike("p1")

        XCTAssertEqual(service.likeCallCount, 1)
        XCTAssertFalse(sut.posts[0].isLiked)
        XCTAssertEqual(sut.posts[0].likes, 0)
    }

    func test_toggleLike_success_keepsTheLike_andTheCacheFollows() async {
        let (sut, service, cache) = makeSUT()
        service.getCommunityPostsResultsQueue = [.success(Self.page(["p1"]))]
        await sut.load()

        await sut.toggleLike("p1")

        XCTAssertTrue(sut.posts[0].isLiked)
        XCTAssertEqual(sut.posts[0].likes, 1)
        let stored = await cache.stored(for: CommunityPostsViewModel.cacheKey(communityId: "c1"))
        XCTAssertEqual(stored?.first?.isLiked, true)
    }
}

// MARK: - Cache en mémoire

actor InMemoryFeedPostsCache: MutableCacheStore {
    typealias Key = String
    typealias Value = FeedPost

    enum Freshness: Sendable { case fresh, stale, expired }

    nonisolated let policy: CachePolicy = .feedPosts
    private var entries: [String: [FeedPost]]
    private let freshness: Freshness

    init(seed: [String: [FeedPost]] = [:], freshness: Freshness = .stale) {
        self.entries = seed
        self.freshness = freshness
    }

    func stored(for key: String) -> [FeedPost]? { entries[key] }

    func load(for key: String) async -> CacheResult<[FeedPost]> {
        guard let items = entries[key] else { return .empty }
        switch freshness {
        case .fresh: return .fresh(items, age: 1)
        case .stale: return .stale(items, age: 600)
        case .expired: return .expired
        }
    }

    func loadIgnoringExpiry(for key: String) async -> (items: [FeedPost], age: TimeInterval)? {
        entries[key].map { ($0, 864_000) }
    }

    func invalidate(for key: String) async { entries[key] = nil }
    func invalidateAll() async { entries.removeAll() }
    func save(_ items: [FeedPost], for key: String) async throws { entries[key] = items }
    func update(for key: String, mutate: @Sendable ([FeedPost]) -> [FeedPost]) async {
        entries[key] = mutate(entries[key] ?? [])
    }
    func mergeUpdate(for key: String, mutate: @Sendable ([FeedPost]) -> [FeedPost]) async {
        entries[key] = mutate(entries[key] ?? [])
    }
}
