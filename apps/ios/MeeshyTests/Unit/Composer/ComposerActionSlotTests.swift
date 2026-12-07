import XCTest
@testable import Meeshy

/// **Les lois de l'emplacement d'action** : la borne des sept mots au-delà de
/// laquelle Retour passe à la ligne (#6537). L'emplacement ne montre plus que
/// l'envoi (décision 6 du 2026-12-07, #22692).
final class ComposerActionSlotTests: XCTestCase {

    // MARK: - La borne des sept mots (#6537)

    /// Le comptage est une loi PURE : les espaces multiples et les retours à la
    /// ligne ne fabriquent pas de mots. `split(whereSeparator:)` écarte les
    /// séparations vides — c'est ce qui rend « a   b\n\nc » égal à trois.
    func test_leComptageIgnoreLesSeparationsVides() {
        XCTAssertEqual(ComposerActionSlot.wordCount(""), 0)
        XCTAssertEqual(ComposerActionSlot.wordCount("   "), 0)
        XCTAssertEqual(ComposerActionSlot.wordCount("a   b\n\nc"), 3)
    }

    /// LES DEUX BORNES, et elles seules : un témoin posé à 3 et à 20 passerait
    /// quelle que soit la valeur du seuil entre les deux.
    func test_laBorneEstSept() {
        XCTAssertEqual(ComposerActionSlot.textStickerWordLimit, 7)
        XCTAssertFalse(ComposerActionSlot.exceedsTextStickerLimit("un deux trois quatre cinq six sept"))
        XCTAssertTrue(ComposerActionSlot.exceedsTextStickerLimit("un deux trois quatre cinq six sept huit"))
    }
}
