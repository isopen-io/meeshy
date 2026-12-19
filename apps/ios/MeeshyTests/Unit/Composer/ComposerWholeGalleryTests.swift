import XCTest
import Combine
@testable import Meeshy

/// **Toute la galerie (G3, G4, #24358)** — les hauteurs vivent dans `ComposerPanelDetentsTests`.
final class ComposerWholeGalleryTests: XCTestCase {

    private func offer(recents: Bool, library: Bool = true) -> ComposerAttachmentOffer {
        ComposerAttachmentOffer(photoLibrary: library, recentMediaStrip: recents, file: true, sources: false,
                                contact: false, poll: false, location: false, emoji: true, sticker: true)
    }

    func test_isOffered_onlyWhenTheBarServesTheMediaGrid() {
        XCTAssertTrue(ComposerWholeGallery.isOffered(offer(recents: true)))
        XCTAssertFalse(ComposerWholeGallery.isOffered(offer(recents: false)), "une porte vers la photothèque n'est pas une grille")
    }

    func test_tabs_wholeGallery_showsTheGalleryAlone_soNoTabRow() {
        XCTAssertEqual(ComposerWholeGallery.tabs([.gallery, .stickers, .emoji], whole: true), [.gallery])
    }

    func test_tabs_underTheField_keepsEveryServedTab() {
        XCTAssertEqual(ComposerWholeGallery.tabs([.gallery, .stickers], whole: false), [.gallery, .stickers])
    }

    func test_tabs_withoutGallery_neverEmpties() {
        XCTAssertEqual(ComposerWholeGallery.tabs([.stickers], whole: true), [.stickers])
    }

    func test_hidesBar_onlyWhileTheGalleryFillsTheWindow() {
        XCTAssertTrue(ComposerWholeGallery.hidesBar(panelOpen: true, detent: .gallery))
        XCTAssertFalse(ComposerWholeGallery.hidesBar(panelOpen: true, detent: .large))
        XCTAssertFalse(ComposerWholeGallery.hidesBar(panelOpen: false, detent: .gallery))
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
