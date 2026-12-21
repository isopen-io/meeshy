import XCTest
import MeeshySDK
@testable import Meeshy

private let cardPostId = "66f0c0ffee0000000000c0de"

/// #19332 — la carte d'un lien de contenu suit ses quatre états (contrat § 3)
/// cache d'abord : une carte connue paraît sans squelette, même périmée ; un
/// 404 dit « indisponible » ; une panne sans rien en mémoire rend l'aperçu
/// d'avant, et ne retire jamais une carte déjà à l'écran.
@MainActor
final class ContentLinkCardViewModelTests: XCTestCase {

    // MARK: - Doubles

    @MainActor
    final class MockContentCardStore: ContentCardStoreProviding {
        var cachedResult: CacheResult<ContentCardResolution> = .empty
        var refreshResult: ContentCardResolution = .failed
        private(set) var cachedCallCount = 0
        private(set) var refreshCallCount = 0
        private(set) var lastRefreshedTarget: ContentLinkTarget?

        func cached(_ target: ContentLinkTarget) -> CacheResult<ContentCardResolution> {
            cachedCallCount += 1
            return cachedResult
        }

        func refresh(_ target: ContentLinkTarget) async -> ContentCardResolution {
            refreshCallCount += 1
            lastRefreshedTarget = target
            return refreshResult
        }

        private(set) var remembered: [String: ContentLinkCardEngagement] = [:]
        var engagementOverride: ContentLinkCardEngagement?

        func engagement(forPostId postId: String) -> ContentLinkCardEngagement? { engagementOverride ?? remembered[postId] }
        func remember(_ engagement: ContentLinkCardEngagement, forPostId postId: String) { remembered[postId] = engagement }
    }

    @MainActor
    final class MockEngaging: ContentLinkCardEngaging {
        private(set) var likes: [(postId: String, liked: Bool, likes: Int)] = []
        private(set) var bookmarks: [(postId: String, bookmarked: Bool)] = []
        var rejects = false

        func like(postId: String, liked: Bool, likes: Int, onRejected: @escaping @MainActor () -> Void) async {
            self.likes.append((postId, liked, likes))
            if rejects { onRejected() }
        }

        func bookmark(postId: String, bookmarked: Bool, onRejected: @escaping @MainActor () -> Void) async {
            bookmarks.append((postId, bookmarked))
            if rejects { onRejected() }
        }
    }

    // MARK: - Fabriques

    private func makeCard(type: String = "REEL", bookmarked: Bool = false, liked: Bool = false, viewed: Bool? = nil,
                          id: String = cardPostId) -> ContentCard {
        let viewedField = viewed.map { ",\"isViewedByMe\":\($0)" } ?? ""
        let post: APIPost = JSONStub.decode("""
        {"id":"\(id)","type":"\(type)","content":"Le coucher de soleil","createdAt":"2026-11-04T09:55:10.287Z",\
        "author":{"id":"a1","username":"amani","displayName":"Amani Diallo"},\
        "viewCount":1234,"likeCount":5,"commentCount":0,"bookmarkCount":12,"isBookmarkedByMe":\(bookmarked),\
        "isLikedByMe":\(liked)\(viewedField)}
        """)
        return ContentCard(post: post, preferredLanguages: [])
    }

    private func makeSUT(
        target: ContentLinkTarget = .content(ContentPathTarget(postId: cardPostId, type: nil)),
        cached: CacheResult<ContentCardResolution> = .empty,
        refresh: ContentCardResolution = .failed,
        excludedPostId: String? = nil,
        engaging: MockEngaging? = nil
    ) -> (ContentLinkCardViewModel, MockContentCardStore) {
        let store = MockContentCardStore()
        store.cachedResult = cached
        store.refreshResult = refresh
        let sut = ContentLinkCardViewModel(target: target, store: store, excludedPostId: excludedPostId,
                                           engaging: engaging ?? MockEngaging())
        return (sut, store)
    }

    // MARK: - Cache d'abord

    func test_init_freshCard_rendersTheCardWithoutSkeleton_andSkipsTheNetwork() async {
        let card = makeCard()
        let (sut, store) = makeSUT(cached: .fresh(.card(card), age: 1))

        XCTAssertEqual(sut.phase, .card(card))
        await sut.load()
        XCTAssertEqual(store.refreshCallCount, 0)
    }

    func test_init_staleCard_rendersTheCardImmediately_thenRevalidatesSilently() async {
        let stale = makeCard(bookmarked: false)
        let fresh = makeCard(bookmarked: true)
        let (sut, store) = makeSUT(cached: .stale(.card(stale), age: 500), refresh: .card(fresh))

        XCTAssertEqual(sut.phase, .card(stale), "aucun squelette quand le cache a une carte, même périmée")
        await sut.load()
        XCTAssertEqual(store.refreshCallCount, 1)
        XCTAssertEqual(sut.phase, .card(fresh))
    }

    func test_init_emptyCache_startsWithTheSkeleton_thenShowsTheCard() async {
        let card = makeCard()
        let target = ContentLinkTarget.tracked(token: "Ab3xYz")
        let (sut, store) = makeSUT(target: target, refresh: .card(card))

        XCTAssertEqual(sut.phase, .loading)
        await sut.load()
        XCTAssertEqual(store.lastRefreshedTarget, target)
        XCTAssertEqual(sut.phase, .card(card))
    }

    // MARK: - Indisponible, pas un contenu, panne

    func test_load_notFound_isUnavailable() async {
        let (sut, _) = makeSUT(refresh: .unavailable(.story))

        await sut.load()

        XCTAssertEqual(sut.phase, .unavailable(.story))
        XCTAssertNil(sut.flow, "une ligne indisponible n'ouvre rien")
    }

    func test_load_notAContent_fallsBackToTheExistingPreview() async {
        let (sut, _) = makeSUT(target: .tracked(token: "Ab3xYz"), refresh: .notContent)

        await sut.load()

        XCTAssertEqual(sut.phase, .fallback)
    }

    func test_load_networkFailureWithoutCache_fallsBackToTheExistingPreview() async {
        let (sut, _) = makeSUT(refresh: .failed)

        await sut.load()

        XCTAssertEqual(sut.phase, .fallback)
    }

    func test_load_networkFailureWithACachedCard_keepsTheCard() async {
        let card = makeCard()
        let (sut, _) = makeSUT(cached: .stale(.card(card), age: 500), refresh: .failed)

        await sut.load()

        XCTAssertEqual(sut.phase, .card(card))
    }

    func test_load_theCarryingPostItself_isNeverItsOwnCard() async {
        let (sut, _) = makeSUT(target: .tracked(token: "Ab3xYz"), refresh: .card(makeCard()),
                               excludedPostId: cardPostId.uppercased())

        await sut.load()

        XCTAssertEqual(sut.phase, .fallback)
    }

    // MARK: - Le toucher ouvre le FLUX du contenu (#21306)

    /// Le type SERVI décide, jamais celui que l'adresse annonçait : un réel cité
    /// par l'ancienne adresse `/feeds/post/<id>` s'ouvre dans les réels.
    func test_flow_isTheFlowOfTheServedType() {
        let expected: [String: ContentCardFlow] = [
            "POST": .feed(postId: cardPostId), "REEL": .reels(postId: cardPostId),
            "STORY": .stories(postId: cardPostId), "STATUS": .moods(postId: cardPostId),
        ]
        for (type, flow) in expected {
            let (sut, _) = makeSUT(target: .content(ContentPathTarget(postId: cardPostId, type: nil)),
                                   cached: .fresh(.card(makeCard(type: type)), age: 1))
            XCTAssertEqual(sut.flow, flow, type)
        }
    }

    func test_flow_whileLoading_isNil() {
        let (sut, _) = makeSUT()

        XCTAssertNil(sut.flow)
    }

    func test_trackedToken_isTheTokenOfATrackedLinkOnly() {
        let (tracked, _) = makeSUT(target: .tracked(token: "Ab3xYz"), cached: .fresh(.card(makeCard()), age: 1))
        let (direct, _) = makeSUT(target: .content(ContentPathTarget(postId: cardPostId, type: .post)),
                                  cached: .fresh(.card(makeCard()), age: 1))

        XCTAssertEqual(tracked.trackedToken, "Ab3xYz", "le clic sur la carte se compte toujours")
        XCTAssertNil(direct.trackedToken)
    }

    func test_sendSubject_isTheCardOfTheServedContent() throws {
        let (reel, _) = makeSUT(target: .tracked(token: "Ab3xYz"), cached: .fresh(.card(makeCard(type: "REEL")), age: 1))
        let (story, _) = makeSUT(cached: .fresh(.card(makeCard(type: "STORY")), age: 1))

        guard case .card(let reelCard)? = reel.sendSubject, case .card(let storyCard)? = story.sendSubject else {
            return XCTFail("une carte affichée s'envoie comme une carte")
        }
        XCTAssertEqual(reelCard.kind, .reel)
        XCTAssertEqual(reelCard.contentId, cardPostId)
        XCTAssertEqual(storyCard.kind, .story)
    }

    func test_sendSubject_carriesTheCanonicalAddressOfItsNature() throws {
        let (mood, _) = makeSUT(cached: .fresh(.card(makeCard(type: "STATUS")), age: 1))
        let (reel, _) = makeSUT(cached: .fresh(.card(makeCard(type: "REEL")), age: 1))

        guard case .card(let moodCard)? = mood.sendSubject, case .card(let reelCard)? = reel.sendSubject else {
            return XCTFail("une carte affichée s'envoie comme une carte")
        }
        XCTAssertEqual(moodCard.url?.absoluteString, "https://meeshy.me/mood/\(cardPostId)")
        XCTAssertEqual(reelCard.url?.absoluteString, "https://meeshy.me/reel/\(cardPostId)")
    }

    func test_carriesSavableMedia_onlyForAVideoOrASound() {
        let (text, _) = makeSUT(cached: .fresh(.card(makeCard(type: "POST")), age: 1))

        XCTAssertFalse(text.carriesSavableMedia, "un texte n'a rien à enregistrer")
    }

    func test_sendSubject_whileLoading_isNil() {
        let (sut, _) = makeSUT()

        XCTAssertNil(sut.sendSubject)
    }

    // MARK: - VoiceOver : un seul élément, une phrase

    func test_accessibilityLabel_namesTheAuthorTheTextAndTheViews_theTogglesSpeakForThemselves() {
        let label = ContentLinkCardCopy.accessibilityLabel(for: makeCard(), showsViews: true)

        XCTAssertTrue(label.contains("Amani Diallo"))
        XCTAssertTrue(label.contains("Le coucher de soleil"))
        XCTAssertTrue(label.contains(ContentLinkCardCopy.views(1234)))
        XCTAssertFalse(label.contains(ContentLinkCardCopy.favorites(12)), "le favori se dit sur son bouton, pas dans la carte")
        XCTAssertFalse(label.contains(ContentLinkCardCopy.viewedByYou), "rien n'est dit d'une vue que la passerelle n'annonce pas")
    }

    func test_accessibilityLabel_viewedByTheReader_saysSo() {
        let label = ContentLinkCardCopy.accessibilityLabel(for: makeCard(viewed: true), showsViews: true)

        XCTAssertTrue(label.contains(ContentLinkCardCopy.viewedByYou))
    }

    /// Le catalogue annonce `%lld` pour un compteur et `%@` pour un nom : un
    /// spécificateur qui survit dirait au lecteur « %lld vues ».
    func test_copy_substitutesEveryArgument_whateverTheLanguage() {
        for produced in [ContentLinkCardCopy.views(3), ContentLinkCardCopy.favorites(1),
                         ContentLinkCardCopy.byAuthor(.status, author: "Amani"),
                         ContentLinkCardCopy.slideshow(2, of: 5)] {
            XCTAssertFalse(produced.contains("%"), "« \(produced) » garde un spécificateur brut")
        }
        XCTAssertTrue(ContentLinkCardCopy.byAuthor(.status, author: "Amani").contains("Amani"))
        XCTAssertTrue(ContentLinkCardCopy.slideshow(2, of: 5).contains("2"))
        XCTAssertTrue(ContentLinkCardCopy.slideshow(2, of: 5).contains("5"))
        XCTAssertEqual(ContentLinkCardCopy.pagePosition(2, of: 5), "2/5")
    }

    // MARK: - Le j'aime et le favori optimistes (#21165, planche § 7.4)

    func test_engagement_isReadFromTheCard_assoonAsTheCardShows() {
        let (sut, _) = makeSUT(cached: .fresh(.card(makeCard(liked: true)), age: 1))

        XCTAssertEqual(sut.engagement, ContentLinkCardEngagement(isLiked: true, likes: 5, isBookmarked: false, bookmarks: 12))
    }

    func test_engagement_aGestureMadeOnAnotherCardOfThePost_winsOverTheCachedCard() {
        let store = MockContentCardStore()
        store.cachedResult = .fresh(.card(makeCard(liked: false)), age: 1)
        store.engagementOverride = ContentLinkCardEngagement(isLiked: true, likes: 6, isBookmarked: false, bookmarks: 12)

        let sut = ContentLinkCardViewModel(target: .content(ContentPathTarget(postId: cardPostId, type: nil)),
                                           store: store, engaging: MockEngaging())

        XCTAssertEqual(sut.engagement?.isLiked, true)
        XCTAssertEqual(sut.engagement?.likes, 6)
    }

    func test_toggleLike_appliesAtOnce_sendsTheWantedState_andSharesItWithTheOtherCards() async {
        let engaging = MockEngaging()
        let (sut, store) = makeSUT(cached: .fresh(.card(makeCard()), age: 1), engaging: engaging)

        await sut.toggleLike()

        XCTAssertEqual(sut.engagement?.isLiked, true)
        XCTAssertEqual(sut.engagement?.likes, 6)
        XCTAssertEqual(engaging.likes.map(\.liked), [true])
        XCTAssertEqual(engaging.likes.map(\.postId), [cardPostId])
        XCTAssertEqual(store.remembered[cardPostId]?.isLiked, true)
    }

    func test_toggleLike_refused_returnsToTheSnapshot() async {
        let engaging = MockEngaging()
        engaging.rejects = true
        let (sut, store) = makeSUT(cached: .fresh(.card(makeCard()), age: 1), engaging: engaging)

        await sut.toggleLike()

        XCTAssertEqual(sut.engagement, ContentLinkCardEngagement(isLiked: false, likes: 5, isBookmarked: false, bookmarks: 12))
        XCTAssertEqual(store.remembered[cardPostId]?.isLiked, false)
    }

    func test_toggleBookmark_appliesAtOnce_andLeavesTheLikeAlone() async {
        let engaging = MockEngaging()
        let (sut, _) = makeSUT(cached: .fresh(.card(makeCard(liked: true)), age: 1), engaging: engaging)

        await sut.toggleBookmark()

        XCTAssertEqual(sut.engagement, ContentLinkCardEngagement(isLiked: true, likes: 5, isBookmarked: true, bookmarks: 13))
        XCTAssertEqual(engaging.bookmarks.map(\.bookmarked), [true])
    }

    func test_toggleLike_withoutACard_doesNothing() async {
        let engaging = MockEngaging()
        let (sut, _) = makeSUT(engaging: engaging)

        await sut.toggleLike()

        XCTAssertNil(sut.engagement)
        XCTAssertTrue(engaging.likes.isEmpty)
    }

    func test_load_theServerAnswer_replacesTheLocalState() async {
        let (sut, _) = makeSUT(cached: .stale(.card(makeCard(liked: false)), age: 500), refresh: .card(makeCard(liked: true)))

        await sut.load()

        XCTAssertEqual(sut.engagement?.isLiked, true)
    }

    // MARK: - Le compteur de vues de MA publication (décision 2026-11-30)

    func test_viewsOpenTheViewers_onlyOnMyPublication_whenTheGatewayServesItsList() {
        let story = makeCard(type: "STORY")
        let post = makeCard(type: "POST")

        XCTAssertTrue(ContentLinkCardViewModel.viewsOpenViewers(card: story, viewerId: "a1", viewerRole: "USER"))
        XCTAssertFalse(ContentLinkCardViewModel.viewsOpenViewers(card: story, viewerId: "someone", viewerRole: "USER"),
                       "les vues d'un autre ne sont pas une commande : le toucher ouvre la feuille")
        XCTAssertFalse(ContentLinkCardViewModel.viewsOpenViewers(card: post, viewerId: "a1", viewerRole: "USER"),
                       "la passerelle ne sert pas la liste d'un post à son auteur : rien de non actionnable")
        XCTAssertTrue(ContentLinkCardViewModel.viewsOpenViewers(card: post, viewerId: "a1", viewerRole: "ADMIN"))
    }

    // MARK: - Le nombre de vues ne se montre qu'à l'auteur (#24747)

    func test_showsViewCount_onlyToTheAuthorOfTheSharedContent() {
        for type in ["STORY", "POST", "REEL"] {
            let card = makeCard(type: type)
            XCTAssertTrue(ContentLinkCardViewModel.showsViewCount(card: card, viewerId: "a1"), type)
            XCTAssertFalse(ContentLinkCardViewModel.showsViewCount(card: card, viewerId: "someone"),
                           "\(type) partagé : un autre lecteur ne voit pas le nombre de vues")
            XCTAssertFalse(ContentLinkCardViewModel.showsViewCount(card: card, viewerId: nil))
            XCTAssertFalse(ContentLinkCardViewModel.showsViewCount(card: card, viewerId: ""))
        }
    }

    func test_accessibilityLabel_forAnotherReader_neverSaysTheViews() {
        let label = ContentLinkCardCopy.accessibilityLabel(for: makeCard(), showsViews: false)

        XCTAssertFalse(label.contains(ContentLinkCardCopy.views(1234)))
        XCTAssertTrue(label.contains("Amani Diallo"))
    }
}
