import XCTest

/// Passe d'interface « entrée » (#25800) : les portes d'accès du SDK (mot de
/// passe oublié, nouveau mot de passe et leurs atomes) bougent par les jetons
/// de K26, ne posent aucune couleur système en dur et laissent la colonne à
/// leur hôte.
final class AuthScreensMotionGuardTests: XCTestCase {

    private static func source(_ file: String) -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Auth/\(file)")
        let text = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        return text.components(separatedBy: "\n")
            .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
            .joined(separator: "\n")
    }

    private static let files = [
        "MeeshyForgotPasswordView.swift", "MeeshyNewPasswordView.swift",
        "Components/AuthActionButton.swift", "Components/AuthInfoHint.swift",
        "Components/AuthTextField.swift", "Components/CountryPicker.swift",
        "Components/LanguageSelector.swift", "Components/MeeshyPasswordField.swift",
        "Components/PasswordStrengthIndicator.swift",
    ]

    func test_authViews_whenRead_declareNoLocalCurve() {
        for file in Self.files {
            let source = Self.source(file)
            XCTAssertFalse(source.isEmpty, "\(file) introuvable")
            XCTAssertFalse(source.contains(".spring("), "\(file) déclare encore un ressort local")
            XCTAssertFalse(source.contains(".easeInOut("), "\(file) déclare encore une courbe locale")
            XCTAssertFalse(source.contains(".easeOut("), "\(file) déclare encore une courbe locale")
            XCTAssertFalse(source.contains("MeeshyAnimation."), "\(file) passe encore par l'ancien ressort")
        }
    }

    func test_authViews_whenRead_paintNoSystemColorNorFixedDarkSurface() {
        for file in Self.files {
            let source = Self.source(file)
            for literal in [".foregroundStyle(.red", "Color.red", ".foregroundStyle(.green", "return .red",
                            "return .green", "return .yellow", "return .orange", "return .gray",
                            "Color(hex: \"2D2D40\")", "Color.white.opacity(MeeshyOpacity.subtle)"] {
                XCTAssertFalse(source.contains(literal), "\(file) pose encore \(literal)")
            }
        }
    }

    func test_authActionButton_whenRead_leavesTheColumnToItsHost() {
        let source = Self.source("Components/AuthActionButton.swift")
        XCTAssertFalse(source.contains(".padding(.horizontal"), "la colonne appartient à l'hôte")
        XCTAssertTrue(source.contains(".meeshyMotion(.rise, value: isEnabled)"))
    }

    func test_newPassword_whenRead_hasOnePrimaryButtonAndMovesBetweenPhases() {
        let source = Self.source("MeeshyNewPasswordView.swift")
        XCTAssertFalse(source.contains("func primaryButton"), "un seul bouton principal : AuthActionButton")
        XCTAssertTrue(source.contains(".meeshyMotion(.morph, value: flow.phase)"))
        XCTAssertTrue(source.contains("auth.newPassword.requestNewLink"))
    }

    func test_forgotPassword_whenRead_animatesModeAndSentState() {
        let source = Self.source("MeeshyForgotPasswordView.swift")
        XCTAssertTrue(source.contains(".meeshyMotion(.rise, value: mode)"))
        XCTAssertTrue(source.contains(".meeshyMotion(.morph, value: emailSent)"))
    }

    func test_infoHint_whenToggled_movesThroughTheKit() {
        XCTAssertTrue(Self.source("Components/AuthInfoHint.swift").contains("meeshyWithMotion(.rise, reduceMotion:"))
    }

    func test_passwordEye_whenToggled_morphsTheGlyphOnly() {
        XCTAssertTrue(Self.source("Components/MeeshyPasswordField.swift")
            .contains(".meeshyMotion(.morph, value: reveal.isRevealed)"))
    }

    func test_strengthIndicator_whenTyping_movesThroughTheKit() {
        XCTAssertTrue(Self.source("Components/PasswordStrengthIndicator.swift")
            .contains(".meeshyMotion(.rise, value: strength)"))
    }
}
