import XCTest
@testable import MeeshyUI

/// **La connexion en un écran et un bouton (#23997) : quelle porte prendre.**
///
/// La loi est écrite trois fois — ici, côté web et côté Android — et doit
/// rendre le même verdict partout : mot de passe saisi ⇒ mot de passe ; sinon
/// adresse e-mail valide ⇒ code par e-mail ; sinon ⇒ refus sous le champ.
@MainActor
final class LoginDoorTests: XCTestCase {

    // MARK: - Mot de passe saisi

    func test_resolve_passwordWithUsername_isPassword() {
        XCTAssertEqual(LoginDoor.resolve(identifier: "awa", password: "motdepasse"), .password)
    }

    func test_resolve_passwordWithEmail_isPassword() {
        XCTAssertEqual(LoginDoor.resolve(identifier: "awa@example.com", password: "motdepasse"), .password)
    }

    func test_resolve_passwordWithPhone_isPassword() {
        XCTAssertEqual(LoginDoor.resolve(identifier: "+33612345678", password: "x"), .password)
    }

    /// « Non vide » se lit à la lettre : la passerelle juge un mot de passe fait
    /// d'espaces, l'écran ne le requalifie pas en demande de code.
    func test_resolve_whitespaceOnlyPassword_isStillPassword() {
        XCTAssertEqual(LoginDoor.resolve(identifier: "awa@example.com", password: " "), .password)
    }

    // MARK: - Mot de passe vide

    func test_resolve_emptyPasswordWithValidEmail_isEmailCode() {
        XCTAssertEqual(LoginDoor.resolve(identifier: "awa@example.com", password: ""), .emailCode)
    }

    func test_resolve_emptyPasswordWithPaddedEmail_isEmailCode() {
        XCTAssertEqual(LoginDoor.resolve(identifier: "  Awa@Example.com \n", password: ""), .emailCode)
    }

    func test_resolve_emptyPasswordWithUsername_needsPasswordOrEmail() {
        XCTAssertEqual(LoginDoor.resolve(identifier: "awa", password: ""), .needsPasswordOrEmail)
    }

    func test_resolve_emptyPasswordWithPhone_needsPasswordOrEmail() {
        XCTAssertEqual(LoginDoor.resolve(identifier: "+33612345678", password: ""), .needsPasswordOrEmail)
    }

    func test_resolve_emptyPasswordWithIncompleteEmail_needsPasswordOrEmail() {
        for identifier in ["awa@", "awa@example", "awa@example.", "@example.com", "a b@example.com"] {
            XCTAssertEqual(LoginDoor.resolve(identifier: identifier, password: ""), .needsPasswordOrEmail, identifier)
        }
    }

    func test_resolve_nothingTyped_needsPasswordOrEmail() {
        XCTAssertEqual(LoginDoor.resolve(identifier: "", password: ""), .needsPasswordOrEmail)
    }

    /// La même validation que l'inscription, jamais une seconde : une adresse
    /// que l'une accepte, l'autre la reconnaît.
    func test_resolve_emptyPassword_followsTheSignupEmailRule() {
        for identifier in ["awa@example.com", "a.b+c@sub.example.org", "awa@example", "awa", "a@b", "alice@com."] {
            let expected: LoginDoor = SignupForm.isEmailValid(identifier) ? .emailCode : .needsPasswordOrEmail
            XCTAssertEqual(LoginDoor.resolve(identifier: identifier, password: ""), expected, identifier)
        }
    }

    // MARK: - « Continuer »

    func test_canContinue_emptyIdentifier_isFalse() {
        XCTAssertFalse(LoginDoor.canContinue(identifier: ""))
        XCTAssertFalse(LoginDoor.canContinue(identifier: "  \n"))
    }

    func test_canContinue_anyIdentifier_isTrue_withoutPassword() {
        for identifier in ["awa", "awa@example.com", "+33612345678", "a"] {
            XCTAssertTrue(LoginDoor.canContinue(identifier: identifier), identifier)
        }
    }

    // MARK: - L'adresse envoyée

    func test_normalizedEmail_trimsAndLowercases() {
        XCTAssertEqual(LoginDoor.normalizedEmail("  Awa@Example.COM \n"), "awa@example.com")
    }
}
