import XCTest
@testable import MeeshyUI
@testable import MeeshySDK

/// #23147 (lot I-picker) — le pack des gabarits installé remplace les grilles LOCALES des décorations figées, et
/// seulement elles : le texte garde sa saisie, le lieu ses coordonnées, les familles vivantes et « Mes stickers »
/// leur section.
@MainActor
final class StickerTemplatesPackTests: XCTestCase {

    func test_isFrozenDecoration_onlyTheFrozenTemplateFamilies() {
        XCTAssertTrue(StickerTemplatesPack.isFrozenDecoration(.love))
        XCTAssertTrue(StickerTemplatesPack.isFrozenDecoration(.party))
        for kept in [StickerPaletteTab.text, .place, .time, .weather, .library, .emoji] {
            XCTAssertFalse(StickerTemplatesPack.isFrozenDecoration(kept), "\(kept.rawValue) garde sa section")
        }
    }

    func test_withoutTemplatesPack_everyFamilyKeepsItsLocalGrid() {
        let familles: [StickerPaletteTab] = [.library, .love, .party]
        XCTAssertEqual(StickerTemplatesPack.families(familles, beside: nil), familles)
        XCTAssertNil(StickerTemplatesPack.replacing(familles, in: nil))
    }

    func test_paletteTab_matches_ignoresCaseAndAccents_andAnEmptyQueryKeepsAll() {
        let titre = StickerPickerView.tabTitle(.love)
        XCTAssertTrue(StickerPaletteTab.love.matches(titre.uppercased()))
        XCTAssertTrue(StickerPaletteTab.love.matches("   "))
        XCTAssertFalse(StickerPaletteTab.love.matches("zzzz-aucun"))
    }
}
