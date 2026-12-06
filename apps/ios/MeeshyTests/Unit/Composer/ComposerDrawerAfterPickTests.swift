import XCTest
@testable import Meeshy

/// **Le panneau du (+) reste ouvert pendant qu'on choisit** (#22110, tranche de
/// #21962). Depuis que les tuiles sont devenues des onglets (#22444, loi 2),
/// chaque onglet-porte branche sa porte telle quelle, sans refermer le panneau.
final class ComposerDrawerAfterPickTests: XCTestCase {

    func test_everyDoorTab_opensItsDoorWithoutClosingThePanel() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Components/UniversalComposerBar+Attachments.swift")
        let code = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        XCTAssertTrue(code.contains("carouselDoor(for: tab)"), "L'onglet ouvre sa porte, le panneau reste là.")
        XCTAssertFalse(code.contains("ComposerDrawerAfterPick"), "Plus aucune tuile ne referme le tiroir.")
    }
}

/// **Le (+) porte le nombre de pièces jointes** (#22110). Le compte réunit les
/// pièces de la barre et celles que l'hôte tient (la conversation garde les
/// siennes) ; VoiceOver le lit, libellé tiré du catalogue.
@MainActor
final class ComposerPlusBadgeTests: XCTestCase {

    private func pieces(_ n: Int) -> [ComposerAttachment] {
        (0..<n).map { ComposerAttachment(id: "p\($0)", type: .image, name: "photo-\($0)") }
    }

    func test_count_noPiece_isZero() {
        XCTAssertEqual(ComposerPlusBadge.count(allAttachments: []), 0)
    }

    func test_count_barPieces_areCounted() {
        XCTAssertEqual(ComposerPlusBadge.count(allAttachments: pieces(3)), 3)
    }

    func test_count_hostPieces_addToBarPieces() {
        XCTAssertEqual(ComposerPlusBadge.count(allAttachments: pieces(1), hostPieces: 2), 3)
    }

    func test_count_negativeHostPieces_neverLowerTheCount() {
        XCTAssertEqual(ComposerPlusBadge.count(allAttachments: pieces(2), hostPieces: -5), 2)
    }

    func test_accessibilityLabel_noPiece_isTheActionAlone() {
        XCTAssertEqual(ComposerPlusBadge.accessibilityLabel(action: "Action", count: 0), "Action")
    }

    func test_accessibilityLabel_pieces_appendsTheCatalogueCount() {
        let catalogue = String.localizedStringWithFormat(
            String(localized: "composer.a11y.plusBadgeCount", bundle: .main), 3
        )
        XCTAssertNotEqual(catalogue, "composer.a11y.plusBadgeCount", "la clé existe au catalogue")
        XCTAssertEqual(ComposerPlusBadge.accessibilityLabel(action: "Action", count: 3), "Action, \(catalogue)")
    }
}
