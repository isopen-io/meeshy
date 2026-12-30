import XCTest
@testable import MeeshySDK

/// #26009 — une réponse de MOI qui omet `profileDecor` (lecture du décor en
/// panne côté passerelle, ou `?fields=` qui l'exclut) ne doit pas effacer le
/// décor tenu. Un décor servi, même vide, reste une assertion « aucun » et
/// l'efface. Les deux sites qui remplacent `currentUser` par une réponse
/// serveur sont couverts : la session (`applySession`) et la revalidation
/// (`refreshCurrentUserProfile` → `updateUserAfterRevalidation`).
@MainActor
final class AuthManagerProfileDecorRevalidationTests: XCTestCase {
    private var originalAuthService: AuthServiceProviding!
    private var mockAuthService: ProfileDecorRevalidationAuthServiceStub!
    private var originalKeychain: (any KeychainStoring)!
    private var mockKeychain: InMemoryKeychainStoreForProfileDecorTests!
    private var originalUser: MeeshyUser?
    private var originalIsAuthenticated = false
    private var originalAuthToken: String?
    private var originalLastProfileRefreshAt: Date?

    override func setUp() async throws {
        try await super.setUp()

        originalUser = AuthManager.shared.currentUser
        originalIsAuthenticated = AuthManager.shared.isAuthenticated
        originalAuthToken = APIClient.shared.authToken
        originalLastProfileRefreshAt = AuthManager.shared.lastProfileRefreshAt
        originalAuthService = AuthManager.shared.authService
        mockAuthService = ProfileDecorRevalidationAuthServiceStub()
        AuthManager.shared.authService = mockAuthService

        originalKeychain = AuthManager.shared.keychain
        mockKeychain = InMemoryKeychainStoreForProfileDecorTests()
        AuthManager.shared.keychain = mockKeychain
        AuthManager.shared.lastProfileRefreshAt = nil

        // Même garde que la suite `voicePublic` : une modification optimiste
        // laissée par une autre suite ne doit pas router les deux sites par
        // un repli qui effacerait le décor pour une raison étrangère au test.
        AuthManager.shared.currentUser = MeeshyUser(id: "reset-placeholder", username: "reset")
        AuthManager.shared.restoreLocalProfileSnapshot(
            ProfileSnapshot(displayName: nil, bio: nil, avatarUrl: nil))
    }

    override func tearDown() async throws {
        AuthManager.shared.authService = originalAuthService
        AuthManager.shared.keychain = originalKeychain
        AuthManager.shared.currentUser = originalUser
        AuthManager.shared.isAuthenticated = originalIsAuthenticated
        AuthManager.shared.lastProfileRefreshAt = originalLastProfileRefreshAt
        APIClient.shared.authToken = originalAuthToken
        try await super.tearDown()
    }

    private var heldDecor: ServedProfileDecor {
        ServedProfileDecor(
            avatarRing: ServedProfileDecorItem(pack: "contours-essentiels", item: "filet", origin: .builtin)
        )
    }

    private func heldUser(id: String = "user-decor") -> MeeshyUser {
        MeeshyUser(
            id: id, username: "alice", email: "alice@test.com",
            role: "USER", systemLanguage: "fr",
            createdAt: "2024-01-01T00:00:00.000Z",
            updatedAt: "2024-01-01T00:00:00.000Z",
            profileDecor: heldDecor
        )
    }

    /// Réponse serveur DÉCODÉE : la clé `profileDecor` est absente ou porte
    /// un objet vide — jamais un `nil` construit en mémoire, qui ne prouverait
    /// pas que le décodage distingue les deux formes.
    private func serverUser(id: String, servedEmptyDecor: Bool = false) throws -> MeeshyUser {
        let base = """
        {"id":"\(id)","username":"alice","email":"alice@test.com","role":"USER","systemLanguage":"fr",\
        "createdAt":"2024-01-01T00:00:00.000Z","updatedAt":"2024-01-01T00:00:00.000Z"
        """
        let decor = servedEmptyDecor
            ? ",\"profileDecor\":{\"avatarRing\":null,\"banner\":null,\"bannerFrame\":null}"
            : ""
        return try JSONDecoder().decode(MeeshyUser.self, from: Data((base + decor + "}").utf8))
    }

    func test_decoding_distinguishesAbsentKeyFromServedEmptyDecor() throws {
        XCTAssertNil(try serverUser(id: "user-decor").profileDecor)
        XCTAssertEqual(try serverUser(id: "user-decor", servedEmptyDecor: true).profileDecor, .empty)
    }

    func test_applySession_responseWithoutTheKey_keepsHeldDecor() throws {
        let auth = AuthManager.shared
        auth.currentUser = heldUser()

        try auth.applySession(token: "tok-decor-1", sessionToken: nil, user: serverUser(id: "user-decor"))

        XCTAssertEqual(auth.currentUser?.profileDecor, heldDecor)
    }

    func test_applySession_servedEmptyDecor_clearsHeldDecor() throws {
        let auth = AuthManager.shared
        auth.currentUser = heldUser()

        try auth.applySession(
            token: "tok-decor-2", sessionToken: nil,
            user: serverUser(id: "user-decor", servedEmptyDecor: true)
        )

        XCTAssertEqual(auth.currentUser?.profileDecor, .empty)
    }

    func test_applySession_otherAccount_receivesNoHeldDecor() throws {
        let auth = AuthManager.shared
        auth.currentUser = heldUser()

        try auth.applySession(token: "tok-decor-3", sessionToken: nil, user: serverUser(id: "other-decor"))

        XCTAssertEqual(auth.currentUser?.id, "other-decor")
        XCTAssertNil(auth.currentUser?.profileDecor)
    }

    func test_refreshCurrentUserProfile_responseWithoutTheKey_keepsHeldDecor() async throws {
        let auth = AuthManager.shared
        try auth.applySession(token: "tok-decor-4", sessionToken: nil, user: heldUser())
        auth.currentUser = heldUser()

        mockAuthService.meResult = .success(try serverUser(id: "user-decor"))
        await auth.refreshCurrentUserProfile()

        XCTAssertEqual(auth.currentUser?.profileDecor, heldDecor)
    }

    func test_refreshCurrentUserProfile_servedEmptyDecor_clearsHeldDecor() async throws {
        let auth = AuthManager.shared
        try auth.applySession(token: "tok-decor-5", sessionToken: nil, user: heldUser())
        auth.currentUser = heldUser()

        mockAuthService.meResult = .success(try serverUser(id: "user-decor", servedEmptyDecor: true))
        await auth.refreshCurrentUserProfile()

        XCTAssertEqual(auth.currentUser?.profileDecor, .empty)
    }

    func test_updateUserAfterRevalidation_otherAccount_receivesNoHeldDecor() throws {
        let auth = AuthManager.shared
        auth.currentUser = heldUser()

        auth.updateUserAfterRevalidation(serverUser(id: "other-decor"), userId: "user-decor", generation: 0)

        XCTAssertEqual(auth.currentUser?.id, "other-decor")
        XCTAssertNil(auth.currentUser?.profileDecor)
    }
}

// MARK: - Stub conforming to AuthServiceProviding
//
// Only `me()` is exercised by this suite; every other method throws to flag
// accidental use — mirrors the pattern in `AuthManagerVoicePublicRevalidationTests`.
private final class ProfileDecorRevalidationAuthServiceStub: AuthServiceProviding, @unchecked Sendable {
    var meResult: Result<MeeshyUser, Error> = .failure(MeeshyError.network(.noConnection))

    func me() async throws -> MeeshyUser {
        switch meResult {
        case .success(let user): return user
        case .failure(let error): throw error
        }
    }

    func login(username: String, password: String, rememberDevice: Bool) async throws -> LoginResponseData {
        throw MeeshyError.network(.noConnection)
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
    func checkAvailability(username: String?, email: String?, phone: String?) async throws -> AvailabilityResponse {
        throw MeeshyError.network(.noConnection)
    }
    func refreshToken(_ currentToken: String, sessionToken: String?) async throws -> LoginResponseData {
        throw MeeshyError.network(.noConnection)
    }
    func logout() async {}
}

// MARK: - In-memory KeychainStoring for AuthManager isolation

private final class InMemoryKeychainStoreForProfileDecorTests: KeychainStoring, @unchecked Sendable {
    private var store: [String: String] = [:]

    func save(_ value: String, forKey key: String, account: String?) throws {
        store[key] = value
    }

    func load(forKey key: String, account: String?) -> String? {
        store[key]
    }

    func delete(forKey key: String, account: String?) {
        store.removeValue(forKey: key)
    }

    func saveAsync(_ value: String, forKey key: String, account: String?) async throws {
        try save(value, forKey: key, account: account)
    }

    func loadAsync(forKey key: String, account: String?) async -> String? {
        load(forKey: key, account: account)
    }
}
