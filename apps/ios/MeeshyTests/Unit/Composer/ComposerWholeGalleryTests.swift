import XCTest
import Combine
@testable import Meeshy

/// **Toute la galerie (G3, G4, #24358)** — les hauteurs vivent dans `ComposerPanelDetentsTests`.
@MainActor
final class ComposerWholeGalleryTests: XCTestCase {

    private func offer(recents: Bool, library: Bool = true) -> ComposerAttachmentOffer {
        ComposerAttachmentOffer(photoLibrary: library, recentMediaStrip: recents, file: true, sources: false,
                                contact: false, poll: false, location: false, emoji: true, sticker: true)
    }

    func test_isOffered_onlyWhenTheBarServesTheMediaGrid() {
        XCTAssertTrue(ComposerWholeGallery.isOffered(offer(recents: true)))
        XCTAssertFalse(ComposerWholeGallery.isOffered(offer(recents: false)), "une porte vers la photothèque n'est pas une grille")
    }

    /// #26142 : tirer la poignée jusqu'en haut agrandit l'onglet qu'on regarde, jamais un autre.
    func test_grownTab_isTheOneOnScreen_forEveryTab() {
        for tab in [ComposerDrawerTab.gallery, .meeshy, .stickers, .poll, .location, .contact, .kernel] {
            XCTAssertEqual(grown(tab).title, tab.label)
        }
        XCTAssertEqual(grown(nil).title, ComposerDrawerTab.gallery.label, "sans choix, l'onglet d'ouverture")
    }

    /// #26142 : la Galerie devient la photothèque d'Apple, et elle seule ; sans hôte qui la serve, la grille grandit.
    func test_grownTab_becomesTheAppleLibrary_onlyFromTheGallery() {
        XCTAssertTrue(grown(.gallery).becomesLibrary)
        XCTAssertTrue(grown(nil).becomesLibrary)
        for tab in [ComposerDrawerTab.meeshy, .stickers, .poll, .location, .contact, .kernel] {
            XCTAssertFalse(grown(tab).becomesLibrary, "\(tab)")
        }
        XCTAssertFalse(grown(.gallery, library: false).becomesLibrary, "sans photothèque câblée")
        XCTAssertFalse(grown(.gallery, served: false).becomesLibrary, "un hôte qui ne reçoit pas le choix")
    }

    private func grown(_ tab: ComposerDrawerTab?, library: Bool = true, served: Bool = true) -> ComposerGrownTab {
        .of(chosen: tab, seed: .profileQuick, offer: offer(recents: true, library: library), servesLibrary: served)
    }

    func test_handle_speaksTheGrownTab_notTheGallery() {
        XCTAssertEqual(ComposerPanelGrabHandle.spokenDetent(.whole, tabTitle: ComposerDrawerTab.kernel.label), ComposerDrawerTab.kernel.label)
    }

    func test_filters_underTheAppleLibrary_onlyTheGalleryLosesItsOwn() {
        let served: [ComposerDrawerTab: Int] = [.gallery: 1, .meeshy: 2, .stickers: 3]
        XCTAssertEqual(ComposerWholeGallery.filters(served, underLibrary: true), [.meeshy: 2, .stickers: 3])
        XCTAssertEqual(ComposerWholeGallery.filters(served, underLibrary: false), served)
    }

    /// #26178 : les filtres tiennent lieu de titre ; seul un onglet qui n'en a pas garde son nom.
    func test_title_whole_onlyForATabWithoutFilters() {
        func title(_ tab: ComposerDrawerTab, whole: Bool = true, library: Bool = false, filters: Bool = false) -> String? {
            ComposerWholeGallery.title(of: tab, whole: whole, underLibrary: library, hasFilters: filters)
        }
        XCTAssertEqual(title(.poll), ComposerDrawerTab.poll.label)
        XCTAssertNil(title(.poll, whole: false))
        XCTAssertNil(title(.gallery, library: true), "le choix Photos / Collections d'Apple est le titre")
        XCTAssertNil(title(.stickers, filters: true))
        XCTAssertNil(title(.kernel), "les puces du Kernel sont dans sa page")
    }

    // MARK: - La conversation déclare son en-tête à la barre (#24592)

    @MainActor
    func test_conversationHeader_declaresItsMeasuredBottom_toTheBar() throws {
        var state = ConversationHeaderState()
        XCTAssertNil(state.composerHost(safeAreaTop: 62, isPreview: false), "une bande non mesurée ne déclare rien : la barre garde ses 90 %")
        state.bandHeight = 66
        XCTAssertEqual(try XCTUnwrap(state.composerHost(safeAreaTop: 62, isPreview: false)).bottom, 128)
        XCTAssertNil(state.composerHost(safeAreaTop: 62, isPreview: true), "l'aperçu n'a pas d'en-tête à recouvrir")
    }

    /// La flamme pend SOUS l'avatar replié, hors de la bande mesurée : la zone s'arrête sous elle (#25194).
    @MainActor
    func test_composerHost_flameHangingBelowTheBand_bottomIsUnderTheFlame() throws {
        var state = ConversationHeaderState()
        state.bandHeight = 66
        state.hangingBottom = 84
        XCTAssertEqual(try XCTUnwrap(state.composerHost(safeAreaTop: 62, isPreview: false)).bottom, 146)
    }

    @MainActor
    func test_composerHost_hangingInsideTheBand_keepsTheBandBottom() throws {
        var state = ConversationHeaderState()
        state.bandHeight = 66
        state.hangingBottom = 40
        XCTAssertEqual(try XCTUnwrap(state.composerHost(safeAreaTop: 62, isPreview: false)).bottom, 128)
    }

    @MainActor
    func test_hostCover_publishesOnlyAChange() {
        let cover = ComposerPanelHostCover()
        var published = 0
        let watch = cover.objectWillChange.sink { published += 1 }
        cover.follow(0)
        cover.follow(0.4)
        cover.follow(0.4)
        cover.follow(1)
        XCTAssertEqual(published, 2, "120 Hz sous l'en-tête : une même valeur ne réévalue rien")
        XCTAssertEqual(cover.headerYield, 1)
        watch.cancel()
    }
}
