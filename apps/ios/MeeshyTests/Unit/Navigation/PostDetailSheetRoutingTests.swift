import XCTest
import Combine
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Le détail d'un post s'ouvre en FEUILLE, et plus jamais en écran empilé
/// (#16676, directive porteur du 2026-11-07).
///
/// Le routeur est le seul canal : toutes les portes poussent `.postDetail`, et
/// c'est lui qui en fait une feuille. Ces témoins le prennent au mot — pile
/// intacte, feuille posée, et aucune présentation qui en croise une autre.
@MainActor
final class PostDetailSheetRoutingTests: XCTestCase {

    private func makeRouter(registry: PresentedSurfaceRegistry = PresentedSurfaceRegistry()) -> Router {
        Router(surfaces: registry, surfaceHandoff: .zero)
    }

    private func makeConversation(id: String = "0000000000000000000000c1") -> Conversation {
        Conversation(id: id, identifier: id, type: .direct, title: "Test", lastMessageAt: Date(), createdAt: Date(), updatedAt: Date())
    }

    private func awaitPresentedPost(_ router: Router, id postId: String) async {
        let presented = expectation(description: "la feuille du post \(postId) monte")
        let watch = router.$presentedPost
            .compactMap { $0 }
            .filter { $0.postId == postId }
            .first()
            .sink { _ in presented.fulfill() }
        await fulfillment(of: [presented], timeout: 2)
        watch.cancel()
    }

    // MARK: - La feuille, pas la pile

    func test_push_postDetail_presentsTheSheet_withoutStacking() {
        let router = makeRouter()

        router.push(.postDetail("p1"))

        XCTAssertTrue(router.path.isEmpty)
        XCTAssertEqual(router.presentedPost?.postId, "p1")
    }

    func test_push_postDetail_carriesTheWholeTarget_toTheSheet() {
        let router = makeRouter()

        router.push(.postDetail("p1", nil, showComments: true, commentId: "c1", parentCommentId: "c0"))

        let post = router.presentedPost
        XCTAssertEqual(post?.showComments, true)
        XCTAssertEqual(post?.commentId, "c1")
        XCTAssertEqual(post?.parentCommentId, "c0")
    }

    func test_sheetIdentity_differsByTargetedComment() {
        let plain = PostDetailSheetTarget(.postDetail("p1"))
        let onComment = PostDetailSheetTarget(.postDetail("p1", nil, showComments: true, commentId: "c1"))

        XCTAssertNotEqual(plain?.id, onComment?.id)
    }

    func test_target_isOnlyBuiltFromAPostRoute() {
        XCTAssertNil(PostDetailSheetTarget(.settings))
    }

    // MARK: - Ce qui part depuis la feuille

    func test_anotherRoute_pushedFromTheSheet_closesItAndLandsBeneath() {
        let router = makeRouter()
        router.push(.postDetail("p1"))

        router.push(.hashtagResults(tag: "meeshy"))

        XCTAssertNil(router.presentedPost)
        XCTAssertEqual(router.path, [.hashtagResults(tag: "meeshy")])
    }

    func test_openingAConversation_closesTheSheet() {
        let router = makeRouter()
        router.push(.postDetail("p1"))

        router.navigateToConversation(makeConversation())

        XCTAssertNil(router.presentedPost)
        XCTAssertEqual(router.path.count, 1)
    }

    func test_replacingTheStack_closesTheSheet() {
        let router = makeRouter()
        router.push(.postDetail("p1"))

        router.replaceStack(with: .settings)

        XCTAssertNil(router.presentedPost)
        XCTAssertEqual(router.path, [.settings])
    }

    /// #24213 — un post ouvert DEPUIS la feuille d'un post (repost, lien, notification) remplace son contenu
    /// sur place : une seule feuille, donc rien ne se croise, et plus d'attente du départ (≈ 630 ms mesurés).
    func test_aRepostOpenedFromTheSheet_replacesItInPlace() {
        let router = makeRouter()
        router.push(.postDetail("p1"))
        var closings = 0
        let watch = router.$presentedPost.dropFirst().filter { $0 == nil }.sink { _ in closings += 1 }
        defer { watch.cancel() }

        router.push(.postDetail("repost"))

        XCTAssertEqual(router.presentedPost?.postId, "repost")
        XCTAssertEqual(closings, 0, "la feuille ne se referme pas pour se rouvrir")
    }

    /// #24213 — un lien de post ne fait pas refermer la feuille ouverte par la racine avant d'arriver :
    /// `push(.postDetail)` dégage lui-même ce qui doit l'être, et la feuille d'un post se remplace sur place.
    func test_aPostLink_clearsItsOwnWay_otherLinksAreClearedByTheRoot() {
        XCTAssertFalse(Router.rootClearsSurfaces(before: .postDetail(postId: "p1")))
        XCTAssertTrue(Router.rootClearsSurfaces(before: .reel(postId: "r1")))
        XCTAssertTrue(Router.rootClearsSurfaces(before: .storyDetail(postId: "s1")))
    }

    func test_aPostOpenedFromTheSheet_underAProfileSheet_stillWaitsForItsDeparture() async {
        let router = makeRouter()
        router.push(.postDetail("p1"))
        router.deepLinkProfileUser = ProfileSheetUser(userId: "u1", username: "u1")

        router.push(.postDetail("p2"))

        XCTAssertNil(router.presentedPost, "deux feuilles ne se croisent pas")
        await awaitPresentedPost(router, id: "p2")
    }

    // MARK: - Une feuille racine déjà ouverte passe la main

    func test_profileSheetOpen_closesFirst_thenThePostRises() async {
        let router = makeRouter()
        router.deepLinkProfileUser = ProfileSheetUser(userId: "u1", username: "alice")

        router.push(.postDetail("p1"))

        XCTAssertNil(router.deepLinkProfileUser)
        XCTAssertNil(router.presentedPost, "la feuille du post attend le départ du profil")
        await awaitPresentedPost(router, id: "p1")
    }

    func test_declaredSurface_isClosedBeforeThePostRises() async {
        let registry = PresentedSurfaceRegistry()
        let router = makeRouter(registry: registry)
        var closed = 0
        _ = registry.declare(.storyViewer, answer: { .closes }) { closed += 1 }

        router.push(.postDetail("p1"))

        XCTAssertEqual(closed, 1)
        XCTAssertNil(router.presentedPost)
        await awaitPresentedPost(router, id: "p1")
    }

    func test_aConversationOpenedWhileThePostWaits_cancelsIt() async {
        let router = makeRouter()
        router.deepLinkProfileUser = ProfileSheetUser(userId: "u1", username: "alice")
        router.push(.postDetail("p1"))

        router.navigateToConversation(makeConversation())
        try? await Task.sleep(nanoseconds: 50_000_000)

        XCTAssertNil(router.presentedPost, "le post en attente ne monte pas sur la conversation ouverte ensuite")
    }

    // MARK: - Présenter une fois la surface partie (#18443)

    private func makeRouterWithStory(handoff: Duration = .milliseconds(60)) -> Router {
        let registry = PresentedSurfaceRegistry()
        var story: PresentedSurfaceToken?
        story = registry.declare(.storyViewer, answer: { .closes }) {
            Task { @MainActor in
                try? await Task.sleep(for: handoff)
                if let story { registry.retire(story) }
            }
        }
        return Router(surfaces: registry, surfaceHandoff: handoff)
    }

    private func settle(_ duration: Duration) async {
        try? await Task.sleep(for: duration)
    }

    func test_present_underAStory_waitsForTheDeparture_thenRunsExactlyOnce() async {
        let router = makeRouterWithStory()
        var runs = 0

        router.present(afterPresentedSurfacesLeave: { runs += 1 })

        XCTAssertEqual(runs, 0, "rien ne se présente pendant que la story descend")
        await settle(.milliseconds(300))
        XCTAssertEqual(runs, 1)
    }

    /// #26059 — le Kernel ouvert depuis Sécurité : deux feuilles empilées partent l'une après l'autre. Montée entre les
    /// deux, celle du post était démontée puis remontée, et son chargement annulé se disait en panne.
    func test_push_underTwoStackedSheets_waitsUntilBothHaveLeft() async {
        let registry = PresentedSurfaceRegistry()
        let tokens = (0..<2).map { _ in registry.declare(.sheet, answer: { .closes }) {} }
        let router = Router(surfaces: registry, surfaceHandoff: .milliseconds(100))

        router.push(.postDetail("p1"))
        await settle(.milliseconds(50))
        registry.retire(tokens[1])
        await settle(.milliseconds(150))
        XCTAssertNil(router.presentedPost, "la feuille du dessous descend encore")

        registry.retire(tokens[0])
        await awaitPresentedPost(router, id: "p1")
    }

    func test_push_aSurfaceThatNeverSaysItLeft_doesNotHoldThePostForever() async {
        let registry = PresentedSurfaceRegistry()
        _ = registry.declare(.sheet, answer: { .closes }) {}
        let router = Router(surfaces: registry, surfaceHandoff: .milliseconds(20))

        router.push(.postDetail("p1"))
        await awaitPresentedPost(router, id: "p1")

        XCTAssertFalse(registry.isLeaving(in: router.surfaceScope), "elle ne retient pas non plus la suivante")
    }

    func test_present_withNothingPresented_runsAtOnce() {
        let router = makeRouter()
        var runs = 0

        router.present(afterPresentedSurfacesLeave: { runs += 1 })

        XCTAssertEqual(runs, 1)
    }

    func test_present_twice_keepsOnlyTheLastRequest() async {
        let router = makeRouterWithStory()
        var ran: [String] = []

        router.present(afterPresentedSurfacesLeave: { ran.append("profil") })
        router.present(afterPresentedSurfacesLeave: { ran.append("communauté") })

        await settle(.milliseconds(300))
        XCTAssertEqual(ran, ["communauté"])
    }

    /// La présentation en attente est oubliée AVANT de s'exécuter : celle
    /// qu'elle demande à son tour, retenue par la fiche qu'elle vient de
    /// refermer, survit à sa propre fin au lieu d'être effacée derrière elle.
    func test_present_aPresentationThatPushesAndPresents_isNotCancelledByItsOwnRun() async {
        let router = makeRouterWithStory()

        router.present(afterPresentedSurfacesLeave: {
            router.push(.settings)
            router.deepLinkProfileUser = ProfileSheetUser(userId: "0000000000000000000000f1", username: "alice")
            router.push(.postDetail("p1"))
        })

        await awaitPresentedPost(router, id: "p1")
        XCTAssertEqual(router.path, [.settings])
        XCTAssertNil(router.deepLinkProfileUser, "la fiche refermée ne remonte pas avec le post")
    }

    // MARK: - La fiche d'un profil, une fois la surface partie (#18443)

    func test_presentProfileSheet_underAStory_mountsOnceTheStoryHasLeft() async {
        let router = makeRouterWithStory()
        let user = ProfileSheetUser(userId: "0000000000000000000000f1", username: "alice")

        router.presentProfileSheet(user)

        XCTAssertNil(router.deepLinkProfileUser, "la fiche ne monte pas pendant que la story descend")
        let mounted = expectation(description: "la fiche monte une fois la story partie")
        let watch = router.$deepLinkProfileUser.first { $0?.userId == user.userId }.sink { _ in mounted.fulfill() }
        await fulfillment(of: [mounted], timeout: 2)
        watch.cancel()
    }

    func test_presentProfileSheet_withNothingPresented_mountsAtOnce() {
        let router = makeRouter()

        router.presentProfileSheet(ProfileSheetUser(userId: "0000000000000000000000f1", username: "alice"))

        XCTAssertEqual(router.deepLinkProfileUser?.userId, "0000000000000000000000f1")
    }

    // MARK: - Fermer

    func test_closePostDetail_closesTheSheet_withoutTouchingThePath() {
        let router = makeRouter()
        router.path = [.settings]
        router.push(.postDetail("p1"))

        router.closePostDetail()

        XCTAssertNil(router.presentedPost)
        XCTAssertEqual(router.path, [.settings])
    }

    func test_closePostDetail_withoutSheet_popsAsBefore() {
        let router = makeRouter()
        router.path = [.settings, .profile]

        router.closePostDetail()

        XCTAssertEqual(router.path, [.settings])
    }

    // MARK: - iPad deux colonnes : le panneau, pas la feuille

    func test_twoColumnLayout_forwardsThePost_toThePanel() {
        let router = makeRouter()
        var forwarded: [Route] = []
        router.onRouteRequested = { route in
            forwarded.append(route)
            return true
        }

        router.push(.postDetail("p1"))

        XCTAssertNil(router.presentedPost)
        XCTAssertFalse(router.presentsPostDetailAsSheet)
        XCTAssertEqual(forwarded, [.postDetail("p1")])
    }

    /// #26059 — une carte du Kernel touchée sur iPad : le panneau s'ouvrait DERRIÈRE la feuille du Kernel, restée ouverte
    /// avec ses clés. Chaque lieu libère l'écran avant de s'y poser.
    func test_twoColumnLayout_everyContentPlace_closesWhatCoversThePanel() {
        for place in [TranslationRequestLedger.Place.post(postId: "p1", commentId: nil), .story(storyId: "s1", commentId: nil), .mood(statusId: "m1")] {
            let registry = PresentedSurfaceRegistry()
            var closed = 0
            _ = registry.declare(.sheet, answer: { .closes }) { closed += 1 }
            let router = makeRouter(registry: registry)
            var forwarded = 0
            router.onRouteRequested = { _ in
                XCTAssertEqual(closed, 1, "\(place) : la feuille part d'abord")
                forwarded += 1
                return true
            }

            TranslatedContentNavigation.open(place, with: router, openConversation: { _, _ in })

            XCTAssertEqual(closed, 1, "\(place)")
            XCTAssertEqual(forwarded, 1, "\(place)")
        }
    }

    func test_contentPlace_aPostOverAPostSheet_stillReplacesItInPlace() {
        let router = makeRouter()
        router.push(.postDetail("p1"))

        TranslatedContentNavigation.open(.post(postId: "p2", commentId: nil), with: router, openConversation: { _, _ in })

        XCTAssertEqual(router.presentedPost?.postId, "p2")
    }

    func test_contentPlace_aMood_opensInItsOwnSurface() {
        let router = makeRouter()

        TranslatedContentNavigation.open(.mood(statusId: "m1"), with: router, openConversation: { _, _ in })

        XCTAssertEqual(router.path, [.moodSpotlight(statusId: "m1")])
    }
}
