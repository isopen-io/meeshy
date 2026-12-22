import XCTest
@testable import MeeshyUI

/// La jauge du mot de passe (#25800) : le score se lit d'une loi pure, sa
/// couleur est un jeton de la charte, et le libellé reste lisible (AA) sur les
/// deux thèmes — le jaune système tombait sous 2:1 sur le fond clair.
final class PasswordStrengthRecipeTests: XCTestCase {

    func test_score_emptyPassword_isZero() {
        XCTAssertEqual(PasswordStrengthRecipe.score(""), 0)
    }

    func test_score_longMixedPassword_isCappedAtFive() {
        XCTAssertEqual(PasswordStrengthRecipe.score("Abcdefghijk1!xyz"), 5)
    }

    func test_tone_lowScores_areError() {
        XCTAssertEqual(PasswordStrengthRecipe.tone(score: 0), .error)
        XCTAssertEqual(PasswordStrengthRecipe.tone(score: 1), .error)
    }

    func test_tone_middleScores_areWarning() {
        XCTAssertEqual(PasswordStrengthRecipe.tone(score: 2), .warning)
        XCTAssertEqual(PasswordStrengthRecipe.tone(score: 3), .warning)
    }

    func test_tone_highScores_areSuccess() {
        XCTAssertEqual(PasswordStrengthRecipe.tone(score: 4), .success)
        XCTAssertEqual(PasswordStrengthRecipe.tone(score: 5), .success)
    }

    func test_labelInk_lightTheme_holdsAAOnWhite() throws {
        let white = try XCTUnwrap(CanvasChromeScheme.relativeLuminance(hex: "FFFFFF"))
        for score in 0...5 {
            let hex = PasswordStrengthRecipe.labelInkHex(score: score, isDark: false)
            let ink = try XCTUnwrap(CanvasChromeScheme.relativeLuminance(hex: hex))
            XCTAssertGreaterThanOrEqual(CanvasChromeScheme.contrastRatio(white, ink), 4.5, "score \(score) : \(hex)")
        }
    }

    func test_errorInk_lightTheme_isTheInkVariant() {
        XCTAssertEqual(AuthInk.errorHex(isDark: false), MeeshyColors.errorInkHex)
        XCTAssertEqual(AuthInk.errorHex(isDark: true), MeeshyColors.errorHex)
    }
}
