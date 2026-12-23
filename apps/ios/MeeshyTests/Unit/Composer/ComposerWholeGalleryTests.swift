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

    /// #26142 : tout en haut, la Galerie ouvre la photothèque d'Apple, et elle seule.
    func test_grownTab_opensTheAppleLibrary_onlyFromTheGallery() {
        var opened = 0
        for tab in [ComposerDrawerTab.meeshy, .stickers, .poll, .location, .contact, .kernel] {
            XCTAssertNil(grown(tab) { opened += 1 }.openLibrary, "\(tab)")
        }
        grown(.gallery) { opened += 1 }.openLibrary?()
        XCTAssertEqual(opened, 1)
        XCTAssertNil(grown(.gallery, library: false).openLibrary, "sans photothèque câblée, la grille grandit")
    }

    func test_reachesTop_onlyOnTheWayUp() {
        XCTAssertTrue(ComposerGrownTab.reachesTop(from: .large, to: .whole))
        XCTAssertTrue(ComposerGrownTab.reachesTop(from: .medium, to: .whole))
        XCTAssertFalse(ComposerGrownTab.reachesTop(from: .whole, to: .whole))
        XCTAssertFalse(ComposerGrownTab.reachesTop(from: .whole, to: .large))
        XCTAssertFalse(ComposerGrownTab.reachesTop(from: .medium, to: .large))
    }

    private func grown(_ tab: ComposerDrawerTab?, library: Bool = true, open: @escaping () -> Void = {}) -> ComposerGrownTab {
        .of(chosen: tab, seed: .profileQuick, offer: offer(recents: true, library: library), library: open)
    }

    func test_handle_speaksTheGrownTab_notTheGallery() {
        XCTAssertEqual(ComposerPanelGrabHandle.spokenDetent(.whole, tabTitle: ComposerDrawerTab.kernel.label), ComposerDrawerTab.kernel.label)
    }

    func test_filters_whole_onlyTheGalleryLosesItsOwn() {
        let served: [ComposerDrawerTab: Int] = [.gallery: 1, .meeshy: 2, .stickers: 3]
        XCTAssertEqual(ComposerWholeGallery.filters(served, whole: true), [.meeshy: 2, .stickers: 3])
        XCTAssertEqual(ComposerWholeGallery.filters(served, whole: false), served)
    }

    func test_hidesBar_onlyWhileATabFillsTheWindow() {
        XCTAssertTrue(ComposerWholeGallery.hidesBar(panelOpen: true, detent: .whole))
        XCTAssertFalse(ComposerWholeGallery.hidesBar(panelOpen: true, detent: .large))
        XCTAssertFalse(ComposerWholeGallery.hidesBar(panelOpen: false, detent: .whole))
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
