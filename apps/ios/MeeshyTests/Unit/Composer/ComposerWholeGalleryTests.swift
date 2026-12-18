import XCTest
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
}
