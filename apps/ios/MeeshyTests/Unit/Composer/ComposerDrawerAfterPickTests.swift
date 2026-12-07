import XCTest
@testable import Meeshy

/// **Le panneau du (+) reste ouvert pendant qu'on choisit** (#22110, tranche de
/// #21962). Depuis que les tuiles sont devenues des onglets (#22444, loi 2),
/// chaque onglet-porte branche sa porte telle quelle, sans refermer le panneau.
final class ComposerDrawerAfterPickTests: XCTestCase {

    private func attachmentsCode() throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Components/UniversalComposerBar+Attachments.swift")
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }

    private func occurrences(of needle: String, in code: String) -> Int {
        code.components(separatedBy: needle).count - 1
    }

    func test_everyDoorTab_opensItsDoorWithoutClosingThePanel() throws {
        let code = try attachmentsCode()
        XCTAssertTrue(code.contains("carouselDoor(for: tab)"), "L'onglet ouvre sa porte, le panneau reste là.")
        XCTAssertFalse(code.contains("ComposerDrawerAfterPick"), "Plus aucune tuile ne referme le tiroir.")
    }

    /// **Une bande des récents, pas deux** (revue de #22444). La Galerie montait
    /// une seconde `RecentMediaStrip` sur le MÊME modèle : la page qui sortait
    /// suspendait la photothèque (`model.suspend()` à sa disparition) pendant
    /// que l'autre la montrait, et chaque bande tenait SA sélection — trois
    /// photos choisies dans Récents, puis la Galerie, et tout repartait de zéro
    /// (loi 4 : la sélection se cumule entre onglets). La bande n'est montée que
    /// par Récents ; la Galerie ouvre la photothèque par le point unique, la
    /// sélection des récents comprise, comme la poignée et la tuile « + ». La
    /// poignée et la Galerie partagent UN relais : la sélection ne se compose
    /// qu'à un endroit, et la photothèque garde ses deux appelants dans la
    /// barre (`ComposerPanelHandleLawTests`).
    func test_theRecentStrip_isMountedByRecentsOnly_andTheGalleryCarriesItsSelection() throws {
        let code = try attachmentsCode()
        XCTAssertEqual(occurrences(of: "RecentMediaStrip(", in: code), 1, "une seule bande construite")
        XCTAssertEqual(occurrences(of: "recentMediaPage", in: code), 2, "déclarée une fois, montée par Récents seul")
        XCTAssertEqual(occurrences(of: "openFullPhotoLibrary(preselecting: recentStripSelectionIds)", in: code), 1,
                       "un seul relais reprend la sélection des récents")
        XCTAssertEqual(occurrences(of: "{ openFullPhotoLibraryKeepingRecentSelection() }", in: code), 2,
                       "la poignée et la Galerie passent par ce relais")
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
