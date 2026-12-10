import XCTest
@testable import Meeshy

/// **La barre de saisie est plus fine** (retour porteur du 2026-12-10, #23181) : le champ, le (+),
/// Envoyer, le sticker suggéré et le micro partagent UNE cote, celle de la puce de langue ; le
/// placeholder est plus petit que le texte, et la puce ne montre plus son drapeau dans le champ.
final class ComposerBarMetricsTests: XCTestCase {

    func test_controls_shareOneSide_thinnerThanTheOld44() {
        XCTAssertLessThan(ComposerBarMetrics.controlSide, 44)
        XCTAssertEqual(ComposerBarMetrics.fieldMinHeight, ComposerBarMetrics.controlSide)
        XCTAssertEqual(ComposerSendButton.side, ComposerBarMetrics.controlSide)
        XCTAssertEqual(ComposerSuggestedStickerButton.side, ComposerBarMetrics.controlSide)
    }

    func test_fieldLine_fitsTheMinimumHeight() {
        let line = ComposerBarMetrics.textSize * 1.2 + 2 * ComposerBarMetrics.fieldVerticalPadding
        XCTAssertLessThanOrEqual(line, ComposerBarMetrics.fieldMinHeight + 1)
    }

    func test_placeholder_isSmallerThanTheText() {
        XCTAssertLessThan(ComposerBarMetrics.placeholderSize, ComposerBarMetrics.textSize)
    }

    func test_languagePill_inTheField_showsTheCodeWithoutTheFlag() {
        XCTAssertEqual(ComposerLanguagePillLabel.parts(flag: "🇫🇷", code: "fr", showsFlag: false), ["FR"])
    }

    func test_languagePill_elsewhere_keepsTheFlag() {
        XCTAssertEqual(ComposerLanguagePillLabel.parts(flag: "🇫🇷", code: "fr", showsFlag: true), ["🇫🇷", "FR"])
    }
}
