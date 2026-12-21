import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Ce que l'application épingle dans le cache des films de stickers (#23108).
final class StickerFilmPinsTests: XCTestCase {

    func test_templateIds_mixedEntries_keepsOnlyCatalogueStickersOnce() {
        let entries: [StickerUsageEntry] = [
            .catalogue(templateId: "cat.animes.duo-calin"),
            .emoji("🎉"),
            StickerUsageEntry(kind: .mee, value: "mee.coeur"),
            StickerUsageEntry(kind: .template, value: "location.postcard"),
            StickerUsageEntry(kind: .library, value: "cat.animes.pas-un-film"),
            .catalogue(templateId: "cat.instants.merci"),
            .catalogue(templateId: "cat.animes.duo-calin"),
        ]

        XCTAssertEqual(StickerFilmPins.templateIds(in: entries), ["cat.animes.duo-calin", "cat.instants.merci"])
    }

    func test_templateIds_noCatalogueSticker_pinsNothing() {
        XCTAssertEqual(StickerFilmPins.templateIds(in: [.emoji("🎉")]), [])
    }

    func test_pinnedTemplateIds_favouritesAndRecents_pinsTheirCatalogueStickers() async {
        let pins = StickerFilmPins(usage: {
            [.catalogue(templateId: "cat.animes.soleil"), .emoji("🎉"), .catalogue(templateId: "cat.instants.merci")]
        })

        let pinned = await pins.pinnedTemplateIds()

        XCTAssertEqual(pinned, ["cat.animes.soleil", "cat.instants.merci"])
    }
}
