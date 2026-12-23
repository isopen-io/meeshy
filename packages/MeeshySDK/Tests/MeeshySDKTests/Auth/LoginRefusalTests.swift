import XCTest
@testable import MeeshySDK

/// #25978, #25979 — décision porteur #25369 : garder l'aide. Un compte
/// VERROUILLÉ (423 `USER_LOCKED`, avec `lockedUntil`) et un compte SANS MOT DE
/// PASSE (401 `PASSWORD_NOT_SET`) remontent jusqu'à l'écran comme des refus
/// typés : l'écran dit quand réessayer, ou offre le lien de connexion, au lieu
/// d'afficher la phrase brute de la passerelle.
@MainActor
final class LoginRefusalTests: XCTestCase {

    private var originalAuthService: AuthServiceProviding!

    override func setUp() async throws {
        try await super.setUp()
        originalAuthService = AuthManager.shared.authService
    }

    override func tearDown() async throws {
        AuthManager.shared.authService = originalAuthService
        AuthManager.shared.errorMessage = nil
        try await super.tearDown()
    }

    private static let lockedBody = #"{"success":false,"error":"User Locked Error","code":"USER_LOCKED","message":"Compte verrouillé jusqu'à 22/12/2026 14:30:00","statusCode":423,"lockedUntil":"2026-12-22T14:30:00.000Z"}"#
    private static let passwordNotSetBody = #"{"success":false,"error":"Password Not Set Error","code":"PASSWORD_NOT_SET","message":"Ce compte n'a pas encore de mot de passe — connectez-vous par lien magique","statusCode":401}"#

    private func classify(status: Int, body: String, authKind: MeeshyEndpointAuthKind) -> MeeshyError? {
        let verdict = APIFailureVerdict.classify(
            statusCode: status, data: Data(body.utf8), authKind: authKind, rejectionPolicy: .opaque,
            dailyLimit: nil, slowMode: nil, decoder: MeeshyCoders.decoder(.api)
        )
        guard case .thrown(let error) = verdict else { return nil }
        return error
    }

    // MARK: - Le transport garde le code et la date

    func test_classify_lockedOnLogin_keepsItsCodeAndLockedUntil() throws {
        let error = try XCTUnwrap(classify(status: 423, body: Self.lockedBody, authKind: .credentials))
        guard case .rejected(let rejection) = error else { return XCTFail("attendu .rejected, reçu \(error)") }
        XCTAssertEqual(rejection.statusCode, 423)
        XCTAssertEqual(rejection.code, "USER_LOCKED")
        XCTAssertEqual(rejection.lockedUntil, Date(timeIntervalSince1970: 1_797_949_800))
    }

    func test_classify_passwordNotSetOnLogin_isATypedRefusal_notInvalidCredentials() throws {
        let error = try XCTUnwrap(classify(status: 401, body: Self.passwordNotSetBody, authKind: .credentials))
        guard case .rejected(let rejection) = error else { return XCTFail("attendu .rejected, reçu \(error)") }
        XCTAssertEqual(rejection.statusCode, 401)
        XCTAssertEqual(rejection.code, "PASSWORD_NOT_SET")
    }

    func test_classify_wrongPasswordOnLogin_staysInvalidCredentials() throws {
        let body = #"{"success":false,"error":"Identifiants invalides","code":"INVALID_CREDENTIALS"}"#
        let error = try XCTUnwrap(classify(status: 401, body: body, authKind: .credentials))
        guard case .auth(.invalidCredentialsWithMessage(_)) = error else {
            return XCTFail("un mot de passe faux reste « identifiants invalides », reçu \(error)")
        }
        XCTAssertNil(LoginRefusal(error: error))
    }

    func test_classify_lockedWithoutDate_fromAnOlderGateway_isLockedWithoutDate() throws {
        let body = #"{"success":false,"error":"User Locked Error","code":"USER_LOCKED","message":"Compte verrouillé"}"#
        let error = try XCTUnwrap(classify(status: 423, body: body, authKind: .credentials))
        XCTAssertEqual(LoginRefusal(error: error), .locked(until: nil))
    }

    func test_classify_423OnABearerRoute_isUnchanged() throws {
        let error = try XCTUnwrap(classify(status: 423, body: Self.lockedBody, authKind: .bearer))
        guard case .server(423, _) = error else { return XCTFail("hors identification, rien ne change, reçu \(error)") }
    }

    // MARK: - Le refus lu depuis l'erreur

    func test_init_readsLockedWithItsDate() {
        let until = Date(timeIntervalSince1970: 1_797_949_800)
        let error = MeeshyError.rejected(APIRejection(statusCode: 423, code: "USER_LOCKED", message: "x", lockedUntil: until))
        XCTAssertEqual(LoginRefusal(error: error), .locked(until: until))
    }

    func test_init_readsPasswordNotSet() {
        let error = MeeshyError.rejected(APIRejection(statusCode: 401, code: "PASSWORD_NOT_SET", message: "x"))
        XCTAssertEqual(LoginRefusal(error: error), .passwordNotSet)
    }

    func test_init_ignoresOtherFailures() {
        XCTAssertNil(LoginRefusal(error: MeeshyError.network(.noConnection)))
        XCTAssertNil(LoginRefusal(error: MeeshyError.server(statusCode: 500, message: "x")))
        XCTAssertNil(LoginRefusal(error: MeeshyError.rejected(APIRejection(statusCode: 409, code: "EMAIL_TAKEN", message: "x"))))
    }

    // MARK: - La connexion rend le refus, sans phrase brute

    func test_login_locked_returnsRefusedWithoutRawMessage() async {
        let until = Date(timeIntervalSince1970: 1_797_949_800)
        AuthManager.shared.authService = RefusingLoginAuthService(
            error: MeeshyError.rejected(APIRejection(statusCode: 423, code: "USER_LOCKED", message: "Compte verrouillé jusqu'à …", lockedUntil: until))
        )

        let outcome = await AuthManager.shared.login(username: "awa", password: "motdepasse1")

        XCTAssertEqual(outcome, .refused(.locked(until: until)))
        XCTAssertNil(AuthManager.shared.errorMessage, "l'écran compose son texte depuis son catalogue")
    }

    func test_login_passwordNotSet_returnsRefused() async {
        AuthManager.shared.authService = RefusingLoginAuthService(
            error: MeeshyError.rejected(APIRejection(statusCode: 401, code: "PASSWORD_NOT_SET", message: "connectez-vous par lien magique"))
        )

        let outcome = await AuthManager.shared.login(username: "awa@example.com", password: "motdepasse1")

        XCTAssertEqual(outcome, .refused(.passwordNotSet))
        XCTAssertNil(AuthManager.shared.errorMessage)
    }

    func test_login_wrongPassword_stillFailsWithItsMessage() async {
        AuthManager.shared.authService = RefusingLoginAuthService(
            error: MeeshyError.auth(.invalidCredentialsWithMessage("Identifiants invalides"))
        )

        let outcome = await AuthManager.shared.login(username: "awa", password: "motdepasse1")

        XCTAssertEqual(outcome, .failed)
        XCTAssertEqual(AuthManager.shared.errorMessage, "Identifiants invalides")
    }
}

private final class RefusingLoginAuthService: AuthServiceProviding, @unchecked Sendable {
    let error: Error

    init(error: Error) { self.error = error }

    func login(username: String, password: String, rememberDevice: Bool) async throws -> LoginResponseData {
        throw error
    }
    func completeLoginWith2FA(twoFactorToken: String, code: String) async throws -> LoginResponseData {
        throw MeeshyError.network(.noConnection)
    }
    func register(request: RegisterRequest) async throws -> LoginResponseData {
        throw MeeshyError.network(.noConnection)
    }
    func requestMagicLink(email: String, deviceFingerprint: String?) async throws -> Int { 0 }
    func validateMagicLink(token: String) async throws -> LoginResponseData {
        throw MeeshyError.network(.noConnection)
    }
    func requestPasswordReset(email: String) async throws {}
    func resetPassword(token: String, newPassword: String) async throws {}
    func sendPhoneCode(phoneNumber: String) async throws {}
    func verifyPhone(phoneNumber: String, code: String) async throws -> VerifyPhoneResponse {
        throw MeeshyError.network(.noConnection)
    }
    func verifyEmail(code: String) async throws {}
    func verifyEmailWithCode(code: String, email: String) async throws {}
    func resendVerificationEmail(email: String) async throws {}
    func confirmEmail(_ request: EmailVerificationRequest) async throws -> LoginResponseData {
        throw MeeshyError.network(.noConnection)
    }
    func checkAvailability(username: String?, email: String?, phone: String?) async throws -> AvailabilityResponse {
        throw MeeshyError.network(.noConnection)
    }
    func refreshToken(_ currentToken: String, sessionToken: String?) async throws -> LoginResponseData {
        throw MeeshyError.network(.noConnection)
    }
    func me() async throws -> MeeshyUser {
        throw MeeshyError.network(.noConnection)
    }
    func logout() async {}
}
