import UIKit
import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

private let publicationId = "66f0c0ffee0000000000c0de"

/// #26806 — ce que l'app lit d'une publication posée sur une scène : cache
/// d'abord, une lecture à la fois, et rien qui efface ce qui est déjà montré.
@MainActor
final class SceneContentCardProviderTests: XCTestCase {

    private typealias Store = ContentLinkCardViewModelTests.MockContentCardStore

    private final class FakeCovers: SceneContentCovering {
        var image: UIImage?
        var arrives: UIImage?
        private(set) var loads = 0

        nonisolated deinit {}

        func held(for card: ContentCard) -> UIImage? { image }
        func load(for card: ContentCard) async -> Bool {
            loads += 1
            guard let arrives else { return false }
            image = arrives
            return true
        }
    }

    private struct Bench {
        let provider: SceneContentCardProvider
        let store: Store
        let covers: FakeCovers
        let links: ContentCardStoreTests.MockTrackedLinkResolver
        let clock: ContentCardStoreTests.TestClock
    }

    private let publication = SceneContentRef(postId: publicationId, type: .reel)

    private func makeBench(cached: CacheResult<ContentCardResolution> = .empty,
                       served: ContentCardResolution = .failed, pageTitle: String? = nil) -> Bench {
        let store = Store()
        store.cachedResult = cached
        store.refreshResult = served
        let covers = FakeCovers()
        let links = ContentCardStoreTests.MockTrackedLinkResolver()
        let clock = ContentCardStoreTests.TestClock()
        let provider = SceneContentCardProvider(cards: store, links: links, covers: covers,
                                                pageTitle: { _ in pageTitle }, now: { clock.now })
        return Bench(provider: provider, store: store, covers: covers, links: links, clock: clock)
    }

    private func makeCard(_ text: String = "Coucher de soleil") -> ContentCard {
        let post: APIPost = JSONStub.decode("""
        {"id":"\(publicationId)","type":"REEL","content":"\(text)","createdAt":"2026-11-04T09:55:10.287Z",\
        "author":{"id":"a1","username":"amani","displayName":"Amani Diallo"},\
        "viewCount":1234,"likeCount":5,"commentCount":2}
        """)
        return ContentCard(post: post, preferredLanguages: [])
    }

    private func shown(by bench: Bench) async -> [SceneContentCardFace] {
        var faces: [SceneContentCardFace] = []
        await bench.provider.refresh(publication) { faces.append($0) }
        return faces
    }

    // MARK: - Cache d'abord

    func test_remembered_showsWhatTheDeviceKnows_evenStale() throws {
        let bench = makeBench(cached: .stale(.card(makeCard()), age: 500))
        let face = try XCTUnwrap(bench.provider.remembered(publication))
        XCTAssertEqual(face.state, .ready)
        XCTAssertEqual(face.author, "Amani Diallo")
        XCTAssertEqual(face.text, "Coucher de soleil")
        XCTAssertEqual(face.counts, .init(views: 1234, likes: 5, comments: 2))
        XCTAssertEqual(bench.store.refreshCallCount, 0)
    }

    func test_remembered_withNothingKnown_isNil() {
        XCTAssertNil(makeBench().provider.remembered(publication))
    }

    func test_refresh_aFreshCard_skipsTheNetwork() async {
        let bench = makeBench(cached: .fresh(.card(makeCard()), age: 1))
        let faces = await shown(by: bench)
        XCTAssertEqual(faces.map(\.state), [.ready])
        XCTAssertEqual(bench.store.refreshCallCount, 0)
    }

    func test_refresh_anUnreadablePublication_saysItIsUnavailable() async {
        let faces = await shown(by: makeBench(served: .unavailable(nil)))
        XCTAssertEqual(faces.map(\.state), [.unavailable])
        XCTAssertNil(faces.first?.author)
    }

    // MARK: - La panne

    func test_refresh_aFailure_removesNothing_andRestsBeforeRetrying() async {
        let bench = makeBench(cached: .stale(.card(makeCard()), age: 500))
        let first = await shown(by: bench)
        XCTAssertEqual(first.map(\.state), [.ready], "la carte connue reste")
        _ = await shown(by: bench)
        XCTAssertEqual(bench.store.refreshCallCount, 1)

        bench.clock.now += SceneContentCardProvider.restAfterFailure + 1
        bench.store.refreshResult = .card(makeCard("Relu"))
        let later = await shown(by: bench)
        XCTAssertEqual(later.last?.text, "Relu")
        XCTAssertEqual(bench.store.refreshCallCount, 2)
    }

    func test_refresh_aFailureWithNothingKnown_showsNothing() async {
        let faces = await shown(by: makeBench())
        XCTAssertTrue(faces.isEmpty)
    }

    // MARK: - La couverture

    func test_refresh_showsTheTextFirst_thenTheCover() async {
        let bench = makeBench(served: .card(makeCard()))
        bench.covers.arrives = UIImage()
        let faces = await shown(by: bench)
        XCTAssertEqual(faces.count, 2)
        XCTAssertNil(faces.first?.cover)
        XCTAssertNotNil(faces.last?.cover)
    }

    func test_refresh_withoutABetterCover_drawsOnce() async {
        let bench = makeBench(served: .card(makeCard()))
        let faces = await shown(by: bench)
        XCTAssertEqual(faces.count, 1)
        XCTAssertEqual(bench.covers.loads, 1)
    }

    // MARK: - Ce qu'une adresse annonce

    func test_facts_aContentAddress_isThePublication_withoutAnyRequest() async throws {
        let bench = makeBench(pageTitle: "Meeshy")
        let url = try XCTUnwrap(URL(string: "https://meeshy.me/reel/\(publicationId)"))
        let facts = await bench.provider.facts(about: url)
        XCTAssertEqual(facts, SceneLinkFacts(publication: publication))
        XCTAssertEqual(bench.links.resolveCallCount, 0)
    }

    func test_facts_aTrackedAddress_isWhatTheTokenDesignates() async throws {
        let bench = makeBench()
        bench.links.resolveResult = .success(ResolvedTrackedLink(kind: "tracking", targetType: "STORY",
                                                                targetId: publicationId))
        let url = try XCTUnwrap(URL(string: "https://meeshy.me/l/abc123"))
        let facts = await bench.provider.facts(about: url)
        XCTAssertEqual(facts, SceneLinkFacts(publication: SceneContentRef(postId: publicationId, type: .story)))
        XCTAssertEqual(bench.links.lastResolvedToken, "abc123")
    }

    func test_facts_aTrackedAddressThatFails_staysAnOrdinaryLink() async throws {
        let bench = makeBench()
        bench.links.resolveResult = .failure(URLError(.notConnectedToInternet))
        let url = try XCTUnwrap(URL(string: "https://meeshy.me/l/abc123"))
        let facts = await bench.provider.facts(about: url)
        XCTAssertEqual(facts, SceneLinkFacts.none)
    }

    func test_facts_anotherSite_isItsPageTitle() async throws {
        let bench = makeBench(pageTitle: "Une recette")
        let url = try XCTUnwrap(URL(string: "https://example.org/recette"))
        let facts = await bench.provider.facts(about: url)
        XCTAssertEqual(facts, SceneLinkFacts(title: "Une recette"))
    }
}
