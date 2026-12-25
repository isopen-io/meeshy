import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #16321 — **un réel à plusieurs médias dit combien il en porte par ses
/// points, jamais par un compteur « n / M ».**
///
/// Recette porteur du 2026-11-05 : le carrousel d'images d'un réel dessinait
/// ses points ○ ○ ○ ET, au coin haut, la pastille « 2 / 3 » — deux fois le
/// même fait. La règle ci-dessous élit UN indicateur par réel : les points du
/// carrousel quand le carrousel les dessine, des points tapables menant à la
/// galerie quand le média affiché n'en a pas (réel mixte, scène), rien sinon.
final class ReelMediaIndicatorTests: XCTestCase {

    func test_resolve_singleMedia_showsNothing() {
        XCTAssertEqual(
            ReelMediaIndicator.resolve(isScene: false, primaryType: .image, visualCount: 1, currentIndex: 0),
            .none
        )
    }

    func test_resolve_imageCarousel_keepsOnlyTheCarouselDots() {
        XCTAssertEqual(
            ReelMediaIndicator.resolve(isScene: false, primaryType: .image, visualCount: 3, currentIndex: 1),
            .carouselDots
        )
    }

    func test_resolve_mixedVideoReel_showsGalleryDotsOnTheVisibleMedia() {
        XCTAssertEqual(
            ReelMediaIndicator.resolve(isScene: false, primaryType: .video, visualCount: 3, currentIndex: 0),
            .galleryDots(total: 3, currentIndex: 0)
        )
    }

    func test_resolve_sceneReelWithSeveralMedia_showsGalleryDots() {
        XCTAssertEqual(
            ReelMediaIndicator.resolve(isScene: true, primaryType: .image, visualCount: 2, currentIndex: 1),
            .galleryDots(total: 2, currentIndex: 1)
        )
    }

    func test_resolve_outOfRangeIndex_isClampedToTheLastDot() {
        XCTAssertEqual(
            ReelMediaIndicator.resolve(isScene: false, primaryType: .video, visualCount: 2, currentIndex: 7),
            .galleryDots(total: 2, currentIndex: 1)
        )
    }

    /// Le compteur textuel est la forme que la recette a refusée. Aucune
    /// mesure de rendu ne la voit sans instrumenter SwiftUI : la garde de
    /// source est ici la seule mesure possible.
    func test_reelChrome_noLongerPaintsAnIndexOverTotalCounter() throws {
        let carousel = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Main/Views/ReelsPlayerView+Carousel.swift")
        let host = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Main/Views/ReelsPlayerView.swift")
            + MyStoriesSourceCorpus.text(of: "Meeshy/Features/Main/Views/ReelPageView.swift")

        XCTAssertFalse(carousel.contains("Text(\"\\(currentIndex + 1) / \\(total)\")"),
                       "le réel ne peint plus de compteur « n / M » : ses points le disent déjà")
        XCTAssertFalse(host.contains("ReelMediaCountBadge("),
                       "la pastille-compteur n'est plus montée sur le réel")
    }

    // MARK: - #25461 (reels-20, 21) — UNE place, sous la barre haute, au bord du ⋯

    func test_topBarTop_belowTheFloor_isTheFloor() {
        XCTAssertEqual(ReelChromeGeometry.topBarTop(safeAreaTop: 20), ReelChromeGeometry.topBarFloor)
    }

    func test_topBarTop_aboveTheFloor_isTheSafeArea() {
        XCTAssertEqual(ReelChromeGeometry.topBarTop(safeAreaTop: 59), 59)
    }

    func test_mediaIndicatorTop_sitsJustBelowTheTopBar() {
        XCTAssertEqual(
            ReelChromeGeometry.mediaIndicatorTop(safeAreaTop: 59),
            59 + FullscreenChromeMetrics.topInset + FullscreenChromeMetrics.tapTarget
        )
    }

    func test_mediaIndicatorTrailing_isTheGutterOfTheMoreDisc() {
        XCTAssertEqual(ReelChromeGeometry.mediaIndicatorTrailing, FullscreenChromeMetrics.edgeInset)
    }

    /// Les deux natures (points du carrousel, points vers la galerie) prennent la
    /// même place, lue de la même source que la barre haute de l'hôte.
    func test_bothIndicators_andTheHostTopBar_readTheSameGeometry() throws {
        let carousel = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ReelsPlayerView+Carousel.swift"))
        let page = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ReelPageView.swift"))
        let host = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ReelsPlayerView.swift"))
        XCTAssertFalse(carousel.contains(".padding(.bottom, 150)"))
        XCTAssertTrue(carousel.contains(".modifier(ReelMediaIndicatorPlacement(safeAreaTop:"))
        XCTAssertTrue(page.contains(".modifier(ReelMediaIndicatorPlacement(safeAreaTop:"))
        XCTAssertTrue(host.contains("ReelChromeGeometry.topBarTop(safeAreaTop: safeArea.top)"))
        XCTAssertFalse(host.contains("max(safeArea.top, 50)"))
    }

    /// Le bouton vers la galerie est du verre du kit ; les points du carrousel,
    /// qui ne sont pas un bouton, n'en prennent pas. Le point actif bascule en mouvement.
    func test_galleryDotsButton_isKitGlass_andTheDotsMoveThroughTheKit() throws {
        let carousel = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ReelsPlayerView+Carousel.swift"))
        XCTAssertTrue(carousel.contains(".meeshyGlass(in: Capsule()"))
        XCTAssertFalse(carousel.contains("Capsule().fill(MeeshyColors.mediaScrim)"))
        XCTAssertTrue(carousel.contains(".meeshyMotion(.rise, value: currentIndex)"))
        XCTAssertEqual(carousel.components(separatedBy: ".meeshyGlass(").count - 1, 1)
    }
}

/// #25461 (reels-08, 09, 28) — la page d'un réel bouge par le kit, et l'avatar
/// dit où il mène.
@MainActor
final class ReelPageMotionAndAvatarTests: XCTestCase {

    func test_avatarDestination_withAStory_opensTheStory() {
        XCTAssertEqual(ReelAvatarDestination(opensStory: true), .story)
    }

    func test_avatarDestination_withoutStory_opensTheProfile() {
        XCTAssertEqual(ReelAvatarDestination(opensStory: false), .profile)
    }

    func test_avatarDestination_labelsDiffer_soVoiceOverNeverLies() {
        XCTAssertNotEqual(ReelAvatarDestination.story.accessibilityLabel,
                          ReelAvatarDestination.profile.accessibilityLabel)
    }

    func test_page_carriesTheDestination_andComparesIt() throws {
        let page = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ReelPageView.swift"))
        XCTAssertTrue(page.contains("ReelAvatarDestination(opensStory: avatarOpensStory).accessibilityLabel"))
        XCTAssertTrue(page.contains("lhs.avatarOpensStory == rhs.avatarOpensStory"))
        XCTAssertTrue(page.contains("lhs.safeAreaTop == rhs.safeAreaTop"))
        let host = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ReelsPlayerView.swift"))
        XCTAssertTrue(host.contains("avatarOpensStory: opensStory(for: reel)"))
    }

    func test_page_animatesOnlyThroughTheKit() throws {
        let page = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ReelPageView.swift"))
        XCTAssertFalse(page.contains(".easeInOut("))
        XCTAssertFalse(page.contains(".spring("))
        XCTAssertEqual(page.components(separatedBy: "meeshyWithMotion(.rise, reduceMotion: reduceMotion)").count - 1, 1)
        let chrome = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ReelPageChrome.swift"))
        XCTAssertTrue(chrome.contains("SocialTranslationMark("), "la langue du réel bascule par la marque commune, qui porte son animation")
    }
}

/// #25461 (reels-24) — un seul accent par écran : la commande audio d'un réel
/// prend la couleur de l'auteur, comme la page et le transcript.
final class ReelAudioControlAccentGuardTests: XCTestCase {

    func test_audioControl_takesThePageAccent_neverTheMediaTint() throws {
        let layer = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ReelAudioLayer.swift"))
        let control = try XCTUnwrap(layer.range(of: "struct ReelAudioControl"))
        XCTAssertFalse(layer[control.upperBound...].contains("accentColor: media.thumbnailColor"))
        let page = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ReelPageView.swift"))
        XCTAssertTrue(page.contains("player: audioPlayer,\n                        accentColor: accentColor,"))
    }
}

/// #25461 (règle 8) — le lecteur de réels se parcourt au clavier sur iPad :
/// ↓ suivant, ↑ précédent, Échap ferme, espace lit ou met en pause une vidéo.
final class ReelKeyStepTests: XCTestCase {

    func test_next_fromTheMiddle_isTheFollowingReel() {
        XCTAssertEqual(ReelKeyStep.target(ids: ["a", "b", "c"], currentId: "b", step: .next), "c")
    }

    func test_previous_fromTheMiddle_isThePrecedingReel() {
        XCTAssertEqual(ReelKeyStep.target(ids: ["a", "b", "c"], currentId: "b", step: .previous), "a")
    }

    func test_next_atTheEnd_goesNowhere() {
        XCTAssertNil(ReelKeyStep.target(ids: ["a", "b"], currentId: "b", step: .next))
    }

    func test_previous_atTheStart_goesNowhere() {
        XCTAssertNil(ReelKeyStep.target(ids: ["a", "b"], currentId: "a", step: .previous))
    }

    func test_unknownCurrent_goesNowhere() {
        XCTAssertNil(ReelKeyStep.target(ids: ["a", "b"], currentId: "z", step: .next))
        XCTAssertNil(ReelKeyStep.target(ids: ["a", "b"], currentId: nil, step: .next))
    }

    func test_player_wiresTheKeyCommands() throws {
        let host = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/ReelsPlayerView.swift"))
        XCTAssertTrue(host.contains(".keyboardShortcut(.downArrow, modifiers: [])"))
        XCTAssertTrue(host.contains(".keyboardShortcut(.upArrow, modifiers: [])"))
        XCTAssertTrue(host.contains(".keyboardShortcut(.cancelAction)"))
        XCTAssertTrue(host.contains(".keyboardShortcut(.space, modifiers: [])"))
    }
}
