import XCTest
@testable import MeeshyUI
@testable import MeeshySDK

/// #23147 (lot I-picker) — l'échelle de pose se lit sur l'ITEM, là où la feuille le connaît : un gabarit ou un item
/// à zones touché SANS texte garde l'échelle de référence, comme un gabarit local ; un item nu se pose en grand.
@MainActor
final class StickerReferencePickTests: XCTestCase {

    private func item(pack: String = "chats-mignons", zoneSlots: [String]) throws -> StickerInstalledShelfItem {
        let ref = try XCTUnwrap(PackStickerRef(pack: pack, rev: 3, key: "carte", alt: "Carte"))
        let zones = zoneSlots.map { slot in
            StickerPackTextZone(slot: slot, label: slot, box: StickerTextBox(x: 0, y: 0, width: 512, height: 96),
                                defaultText: "Toi", maxLength: 12, maxLines: 1, minFontSize: 20, maxFontSize: 64,
                                color: "#1c1941", weight: .bold, align: .center)
        }
        let revisionItem = StickerPackRevisionItem(key: "carte", titles: ["fr": "Carte"], alt: "Carte",
                                                   meaning: StickerPackItemMeaning(mood: nil, category: nil, keywords: [:],
                                                                                   moment: nil),
                                                   variants: [], zones: zones)
        return StickerInstalledShelfItem(ref: ref, item: revisionItem, title: "Carte",
                                         kind: zones.isEmpty ? .normal : .instant)
    }

    func test_anItemWithZones_touchedWithoutText_keepsTheReferenceScale() throws {
        let zoned = try item(zoneSlots: ["prenom"])
        let pick = StickerReferencePick(item: zoned, reference: .pack(zoned.ref))
        XCTAssertEqual(pick.sceneScale, StorySticker.referenceScale)
    }

    func test_aTemplateOfThePublishedPack_keepsTheReferenceScale() throws {
        let template = try item(pack: StickerInstalledShelf.templatesPack, zoneSlots: [])
        XCTAssertEqual(StickerReferencePick(item: template, reference: .pack(template.ref)).sceneScale,
                       StorySticker.referenceScale)
    }

    func test_aPlainItem_isPosedLarge() throws {
        let plain = try item(zoneSlots: [])
        XCTAssertEqual(StickerReferencePick(item: plain, reference: .pack(plain.ref)).sceneScale, StorySticker.posedScale)
    }
}
