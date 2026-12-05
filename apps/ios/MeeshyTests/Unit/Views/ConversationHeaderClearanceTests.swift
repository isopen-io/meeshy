import XCTest
@testable import Meeshy

/// #21691 — ce qui flotte sous l'en-tête (bannière d'erreur, bandeau de
/// résultats de recherche) se pose sous la bande MESURÉE quand elle est repliée
/// (#7998 : elle grandit avec Dynamic Type), jamais sous une hauteur figée qui
/// la laisserait chevaucher. Dépliée, la bande ne publie pas sa hauteur : le
/// dégagement de l'en-tête déplié reste.
@MainActor
final class ConversationHeaderClearanceTests: XCTestCase {

    func test_top_collapsedHeader_unmeasured_keepsTheFloor() {
        XCTAssertEqual(ConversationHeaderClearance.top(for: .errorBanner, measuredBand: 0, isHeaderExpanded: false), 56)
        XCTAssertEqual(ConversationHeaderClearance.top(for: .searchResults, measuredBand: 0, isHeaderExpanded: false), 100)
    }

    func test_top_collapsedHeader_tallerBand_followsTheMeasure() {
        XCTAssertEqual(ConversationHeaderClearance.top(for: .errorBanner, measuredBand: 80, isHeaderExpanded: false), 80)
        XCTAssertEqual(ConversationHeaderClearance.top(for: .searchResults, measuredBand: 80, isHeaderExpanded: false), 124,
                       "le bandeau de résultats se pose aussi sous la barre de recherche")
    }

    func test_top_expandedHeader_keepsTheExpandedClearance_whateverTheStaleMeasure() {
        XCTAssertEqual(ConversationHeaderClearance.top(for: .errorBanner, measuredBand: 30, isHeaderExpanded: true), 72)
        XCTAssertEqual(ConversationHeaderClearance.top(for: .searchResults, measuredBand: 30, isHeaderExpanded: true), 140)
    }
}
