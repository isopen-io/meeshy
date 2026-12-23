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
        XCTAssertEqual(LoginDoor.resolve(identifier: "+33612345678", password: "motdepasse"), .password)
    }

    /// Les espaces comptent : la passerelle juge un mot de passe fait
    /// d'espaces, l'écran ne le requalifie pas en demande de code.
    func test_resolve_whitespaceOnlyPassword_isStillPassword() {
        XCTAssertEqual(LoginDoor.resolve(identifier: "awa@example.com", password: "      "), .password)
    }

    /// #25911 — un mot de passe COMMENCÉ dit qu'on veut entrer par lui : même
    /// avec une adresse, aucun lien ne part, et la porte attend le minimum du
    /// serveur moins deux caractères.
    func test_resolve_startedPassword_waitsForTheServerMinimumMinusTwo() {
        XCTAssertEqual(LoginDoor.passwordUnlockLength, SignupForm.passwordMinLength - 2)
        for identifier in ["awa", "awa@example.com", "+33612345678"] {
            XCTAssertEqual(LoginDoor.resolve(identifier: identifier, password: "abc"), .needsPasswordOrEmail, identifier)
            XCTAssertEqual(LoginDoor.resolve(identifier: identifier, password: "abcd"), .password, identifier)
        }
    }

    /// Le serveur, le web et Android comptent en unités UTF-16 : deux emojis
    /// en font quatre, partout.
    func test_acceptsPassword_countsLikeTheServer() {
        XCTAssertTrue(LoginDoor.acceptsPassword("🔐🔐"))
        XCTAssertFalse(LoginDoor.acceptsPassword("🔐"))
        XCTAssertFalse(LoginDoor.acceptsPassword(""))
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
        XCTAssertFalse(LoginDoor.canContinue(identifier: "", password: "motdepasse"))
        XCTAssertFalse(LoginDoor.canContinue(identifier: "  \n", password: "motdepasse"))
    }

    func test_canContinue_withoutPassword_onlyForAnEmail() {
        XCTAssertTrue(LoginDoor.canContinue(identifier: "awa@example.com", password: ""))
        for identifier in ["awa", "+33612345678", "awa@"] {
            XCTAssertFalse(LoginDoor.canContinue(identifier: identifier, password: ""), identifier)
        }
    }

    func test_canContinue_withAPassword_forEveryIdentifier() {
        for identifier in ["awa", "awa@example.com", "+33612345678"] {
            XCTAssertFalse(LoginDoor.canContinue(identifier: identifier, password: "abc"), identifier)
            XCTAssertTrue(LoginDoor.canContinue(identifier: identifier, password: "abcd"), identifier)
        }
    }

    // MARK: - L'adresse envoyée

    func test_normalizedEmail_trimsAndLowercases() {
        XCTAssertEqual(LoginDoor.normalizedEmail("  Awa@Example.COM \n"), "awa@example.com")
    }
}
