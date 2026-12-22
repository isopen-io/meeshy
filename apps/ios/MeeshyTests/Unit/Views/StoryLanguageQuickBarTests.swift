import XCTest
@testable import Meeshy

/// Le seul morceau de logique pure de la barre rapide de langues : décider
/// quelle pastille est « active » (surlignée). La comparaison doit être
/// insensible à la casse et tolérer les variantes BCP-47 (`pt-BR` ↔ `pt`),
/// sinon la langue effectivement affichée n'est jamais mise en évidence.
final class StoryLanguageQuickBarTests: XCTestCase {

    func test_isActive_exactMatch_true() {
        XCTAssertTrue(StoryLanguageQuickBar.isActive("fr", active: "fr"))
    }

    func test_isActive_caseInsensitive_true() {
        XCTAssertTrue(StoryLanguageQuickBar.isActive("EN", active: "en"))
    }

    func test_isActive_bcp47VariantSharesBase_true() {
        XCTAssertTrue(StoryLanguageQuickBar.isActive("pt-BR", active: "pt"))
        XCTAssertTrue(StoryLanguageQuickBar.isActive("pt", active: "pt-BR"))
    }

    func test_isActive_nilActive_false() {
        XCTAssertFalse(StoryLanguageQuickBar.isActive("fr", active: nil))
    }

    func test_isActive_differentLanguage_false() {
        XCTAssertFalse(StoryLanguageQuickBar.isActive("fr", active: "en"))
    }

    // MARK: - #25565 — la cible dépasse le glyphe, sans mordre la voisine

    func test_touchMargins_flagOf22_growsTowards44_inHeight() {
        let margins = StoryLanguageQuickBar.touchMargins(visualSide: 22, spacing: 6)
        XCTAssertEqual(margins.vertical, 11, accuracy: 0.001, "22 + 2 × 11 = 44")
    }

    func test_touchMargins_widthIsBoundedByHalfTheGap() {
        let margins = StoryLanguageQuickBar.touchMargins(visualSide: 22, spacing: 6)
        XCTAssertEqual(margins.horizontal, 3, accuracy: 0.001, "deux voisines à 6 pt partagent l'écart sans se chevaucher")
    }

    func test_touchMargins_aTargetAlreadyAt44_addsNothing() {
        XCTAssertEqual(StoryLanguageQuickBar.touchMargins(visualSide: 44, spacing: 6),
                       StoryQuickBarTouchMargins(horizontal: 0, vertical: 0))
    }

    func test_theBar_extendsItsTargets_andAnimatesByK26() throws {
        let bar = MyStoriesSourceCorpus.strippingComments(
            try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Stories/Views/StoryLanguageQuickBar.swift"))
        XCTAssertEqual(bar.components(separatedBy: ".meeshyTouchMargin(").count - 1, 2, "le drapeau et le « + »")
        XCTAssertFalse(bar.contains(".spring("))
        XCTAssertEqual(bar.components(separatedBy: ".meeshyMotion(.morph, value: highlightedIndex)").count - 1, 2)
    }
}
