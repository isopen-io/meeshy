import XCTest
@testable import Meeshy

/// **Le tiroir du (+) reste ouvert pendant qu'on choisit** (#22110, tranche de
/// #21962). Un choix fait dans le tiroir ou rendu par un sélecteur du système
/// rejoint la zone d'attachement SANS refermer le tiroir ; seules les tuiles
/// qui prennent la place du tiroir (la prise vocale, le panneau d'emoji) le
/// referment.
final class ComposerDrawerAfterPickTests: XCTestCase {

    func test_keepsOpen_systemPickerTiles_keepTheDrawer() {
        let pickers: [ComposerAttachmentTileKind] = [.photo, .camera, .file, .sources, .contact, .poll, .location, .sticker]
        for tile in pickers {
            XCTAssertTrue(ComposerDrawerAfterPick.keepsOpen(tile: tile), "\(tile) rend sa pièce au tiroir ouvert")
        }
    }

    func test_keepsOpen_voice_closesTheDrawer_recordingTakesTheRow() {
        XCTAssertFalse(ComposerDrawerAfterPick.keepsOpen(tile: .voice))
    }

    func test_keepsOpen_emoji_closesTheDrawer_emojiPanelTakesItsPlace() {
        XCTAssertFalse(ComposerDrawerAfterPick.keepsOpen(tile: .emoji))
    }

    func test_keepsOpen_everyTile_hasAnAnswer_onlyTwoClose() {
        let closing = ComposerAttachmentTileKind.allCases.filter { !ComposerDrawerAfterPick.keepsOpen(tile: $0) }
        XCTAssertEqual(Set(closing), [.voice, .emoji])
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
