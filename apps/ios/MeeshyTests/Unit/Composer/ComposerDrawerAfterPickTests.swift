import XCTest
@testable import Meeshy

/// **Le tiroir du (+) reste ouvert pendant qu'on choisit** (#22110, tranche de
/// #21962). Depuis que le vocal a quitté les tuiles (#22113, loi 1 : il garde
/// le micro du champ), AUCUNE tuile ne prend la place du tiroir : chacune
/// branche sa porte telle quelle, sans le refermer.
final class ComposerDrawerAfterPickTests: XCTestCase {

    func test_everyTile_opensItsDoorWithoutClosingTheDrawer() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Components/UniversalComposerBar+Attachments.swift")
        let code = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        XCTAssertTrue(code.contains("ComposerDrawerTile(kind: kind, action: carouselDoor(for: kind))"),
                      "La tuile ouvre sa porte, le tiroir reste là.")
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
