import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// **Plusieurs comptes sur l'appareil (#8286).**
///
/// Le vrai `AuthManager.shared`, ses deux coutures (`authService`, `keychain`)
/// bouchonnées, la cascade complète de sortie de session comprise — c'est ce
/// que l'hôte applicatif permet et que l'hôte SPM ne permet pas (la cascade y
/// atteint `UNUserNotificationCenter`).
///
/// Ce qui est prouvé : le premier compte est gardé sans question ; la case
/// « Rester connecté » n'est proposée qu'au compte supplémentaire ; on passe
/// d'un compte gardé à l'autre et retour SANS mot de passe ; un compte non
/// gardé est fermé quand on le quitte ; « Déconnexion » garde le compte listé
/// mais exige de nouveau le mot de passe.
@MainActor
final class AuthAccountSwitchingTests: XCTestCase {

    private var originalAuthService: AuthServiceProviding!
    private var stub: AccountSwitchStubAuthService!
    private var originalKeychain: (any KeychainStoring)!
    private var originalOrigin: String!
    private var originalCustomHost: String!

    override func setUp() async throws {
        try await super.setUp()
        originalOrigin = MeeshyConfig.shared.persistedServerOrigin
        originalCustomHost = MeeshyConfig.shared.customHost
        MeeshyConfig.shared.applyServerOrigin(Self.production)
        originalAuthService = AuthManager.shared.authService
        stub = AccountSwitchStubAuthService()
        AuthManager.shared.authService = stub
        originalKeychain = AuthManager.shared.keychain
        AuthManager.shared.keychain = AccountSwitchKeychain()
        await AuthManager.shared.cancelPendingTokenRefreshForTesting()
        await AuthManager.shared.logout()
        AuthManager.shared.savedAccounts.forEach { AuthManager.shared.removeSavedAccount(userId: $0.id) }
    }

    override func tearDown() async throws {
        await AuthManager.shared.cancelPendingTokenRefreshForTesting()
        await AuthManager.shared.logout()
        AuthManager.shared.savedAccounts.forEach { AuthManager.shared.removeSavedAccount(userId: $0.id) }
        AuthManager.shared.authService = originalAuthService
        AuthManager.shared.keychain = originalKeychain
        MeeshyConfig.shared.applyServerOrigin(originalOrigin)
        MeeshyConfig.shared.customHost = originalCustomHost
        try await super.tearDown()
    }

    // MARK: - Fixtures

    private static let alice = MeeshyUser(id: "acct-alice", username: "alice", email: "alice@test.io", displayName: "Alice")
    private static let bob = MeeshyUser(id: "acct-bob", username: "bob", email: "bob@test.io", displayName: "Bob")

    private func signIn(_ user: MeeshyUser, token: String, keepSignedIn: Bool = true) async {
        stub.loginResult = .success(LoginResponseData(
            user: user, token: token, sessionToken: "s-\(token)", expiresIn: 3600, requires2FA: nil, twoFactorToken: nil
        ))
        await AuthManager.shared.login(username: user.username, password: "secret", keepSignedIn: keepSignedIn)
    }

    private var auth: AuthManager { AuthManager.shared }

    // MARK: - Le premier compte

    func test_login_firstAccount_keepsItsSessionWithoutAsking() async {
        XCTAssertFalse(auth.offersKeepSignedIn, "rien à proposer au premier compte")

        await signIn(Self.alice, token: "tA")

        XCTAssertEqual(auth.savedAccounts.first?.keepsSession, true)
        XCTAssertTrue(auth.hasPreservedSession(for: Self.alice.id))
    }

    // MARK: - La case « Rester connecté »

    func test_suspendActiveSession_keepsTheAccountAndOffersTheCheckbox() async {
        await signIn(Self.alice, token: "tA")

        await auth.suspendActiveSession()

        XCTAssertFalse(auth.isAuthenticated)
        XCTAssertTrue(auth.hasPreservedSession(for: Self.alice.id))
        XCTAssertTrue(auth.offersKeepSignedIn)
    }

    func test_login_keepSignedInOff_sendsRememberDeviceFalse() async {
        await signIn(Self.alice, token: "tA")
        await auth.suspendActiveSession()

        await signIn(Self.bob, token: "tB", keepSignedIn: false)

        XCTAssertEqual(stub.rememberDeviceValues.last, false)
        XCTAssertEqual(auth.savedAccounts.first { $0.id == Self.bob.id }?.keepsSession, false)
    }

    // MARK: - Changer de compte

    func test_switchAccount_betweenPreservedAccounts_needsNoPassword_andComesBack() async {
        await signIn(Self.alice, token: "tA")
        await auth.suspendActiveSession()
        await signIn(Self.bob, token: "tB")
        let loginsBefore = stub.loginCallCount

        let toAlice = await auth.switchAccount(to: Self.alice.id)

        XCTAssertTrue(toAlice)
        XCTAssertEqual(auth.currentUser?.id, Self.alice.id)
        XCTAssertEqual(auth.authToken, "tA")
        XCTAssertTrue(auth.isAuthenticated)

        let toBob = await auth.switchAccount(to: Self.bob.id)

        XCTAssertTrue(toBob)
        XCTAssertEqual(auth.currentUser?.id, Self.bob.id)
        XCTAssertEqual(auth.authToken, "tB")
        XCTAssertEqual(stub.loginCallCount, loginsBefore, "aucune bascule ne repasse par le mot de passe")
        XCTAssertFalse(auth.isSwitchingAccount)
    }

    func test_switchAccount_leavingAnAccountNotKept_endsItsSession() async {
        await signIn(Self.alice, token: "tA")
        await auth.suspendActiveSession()
        await signIn(Self.bob, token: "tB", keepSignedIn: false)

        _ = await auth.switchAccount(to: Self.alice.id)

        XCTAssertFalse(auth.hasPreservedSession(for: Self.bob.id))
        let bobAgain = await auth.switchAccount(to: Self.bob.id)
        XCTAssertFalse(bobAgain, "revenir à un compte non gardé exige le mot de passe")
        XCTAssertEqual(auth.currentUser?.id, Self.alice.id, "un refus laisse le compte actuel en place")
    }

    // MARK: - Les codes des conversations (#20761, #20764)

    private static let chat = "0000000000000000000000d1"

    /// Le gestionnaire tel que l'app le branche : seuls le coffre et le centre de notifications sont des doubles.
    private func makeLocks(_ center: NotificationCenter) -> ConversationLockManager {
        let suite = "switch-locks-\(UUID().uuidString)"
        let container = FileManager.default.temporaryDirectory.appendingPathComponent(suite, isDirectory: true)
        try? FileManager.default.createDirectory(at: container, withIntermediateDirectories: true)
        addTeardownBlock {
            UserDefaults().removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: container)
        }
        let locks = ConversationLockManager(
            vault: InMemoryConversationLockVault(), defaults: UserDefaults(suiteName: suite)!, biometrics: StubBiometricUnlocker(),
            iterations: 1_000, mirror: ConversationLockMirror(container: container, sharedDefaults: nil),
            isProtectedDataAvailable: { true }, hasKernel: { true }, notificationCenter: center
        )
        locks.setLock(conversationId: Self.chat, pin: "1234")
        return locks
    }

    private func suspendAndWaitForTheExit(_ center: NotificationCenter) async {
        let exit = XCTNSNotificationExpectation(name: .conversationLockSessionDidExit, object: nil, notificationCenter: center)
        await auth.suspendActiveSession()
        await fulfillment(of: [exit], timeout: 5)
    }

    /// #20764 — chez Bob, rien de ce qu'Alice a protégé ; au retour, tout est là.
    func test_switchAccount_andBack_keepsTheCodesOfEachAccount_apart() async {
        await signIn(Self.alice, token: "tA")
        let center = NotificationCenter(), locks = makeLocks(center)
        XCTAssertTrue(locks.moveToKernel(Self.chat))

        await suspendAndWaitForTheExit(center)
        XCTAssertTrue(locks.isLocked(Self.chat), "personne n'est connecté : rien ne se découvre")
        await signIn(Self.bob, token: "tB")
        XCTAssertFalse(locks.isLocked(Self.chat))
        XCTAssertFalse(locks.mayBeInKernel(Self.chat))
        XCTAssertFalse(locks.verifyLock(conversationId: Self.chat, pin: "1234"))
        XCTAssertTrue(locks.setLock(conversationId: Self.chat, pin: "9999"))
        locks.removeAllLocks()
        _ = await auth.switchAccount(to: Self.alice.id)

        XCTAssertTrue(locks.isLocked(Self.chat))
        XCTAssertTrue(locks.isInKernel(Self.chat))
        XCTAssertTrue(locks.verifyLock(conversationId: Self.chat, pin: "1234"))
    }

    /// #26829 — ni retirer le dernier compte gardé, ni fermer la dernière session : à la reconnexion, le chat redemande
    /// son code, et le Kernel d'Alice le range toujours.
    func test_noSignOut_wipesTheCodes_notEvenTheLastOne() async {
        await signIn(Self.alice, token: "tA")
        let center = NotificationCenter(), locks = makeLocks(center)
        XCTAssertTrue(locks.moveToKernel(Self.chat))
        await suspendAndWaitForTheExit(center)
        auth.removeSavedAccount(userId: Self.alice.id)
        await signIn(Self.bob, token: "tB")

        let bobLeft = XCTNSNotificationExpectation(name: .conversationLockSessionDidExit, object: nil, notificationCenter: center)
        await auth.logout()
        await fulfillment(of: [bobLeft], timeout: 5)
        await signIn(Self.alice, token: "tA2")

        XCTAssertTrue(locks.isLocked(Self.chat))
        XCTAssertTrue(locks.isInKernel(Self.chat))
        XCTAssertFalse(locks.admitsOpening(Self.chat))
        XCTAssertTrue(locks.verifyLock(conversationId: Self.chat, pin: "1234"))
    }

    // MARK: - Production et staging mêlés (#21244)

    private static let production = MeeshyConfig.ServerEnvironment.production.origin
    private static let staging = MeeshyConfig.ServerEnvironment.staging.origin
    private static let carol = MeeshyUser(id: "acct-carol", username: "carol", email: "carol@test.io", displayName: "Carol")

    private func signIn(_ user: MeeshyUser, token: String, on origin: String) async {
        MeeshyConfig.shared.applyServerOrigin(origin)
        await signIn(user, token: token)
    }

    func test_switchAccount_productionToStagingToProduction_appliesEachAccountsEnvironment_withoutPassword() async {
        await signIn(Self.alice, token: "tA", on: Self.production)
        await auth.suspendActiveSession()
        await signIn(Self.bob, token: "tB", on: Self.staging)
        await auth.suspendActiveSession()
        await signIn(Self.carol, token: "tC", on: Self.production)
        let loginsBefore = stub.loginCallCount

        let toStaging = await auth.switchAccount(to: Self.bob.id)

        XCTAssertTrue(toStaging)
        XCTAssertEqual(MeeshyConfig.shared.serverOrigin, Self.staging, "le jeton de Bob part vers le staging, qui l'a émis")
        XCTAssertEqual(MeeshyConfig.shared.persistedServerOrigin, Self.staging)
        XCTAssertEqual(auth.authToken, "tB")

        let backToProduction = await auth.switchAccount(to: Self.alice.id)

        XCTAssertTrue(backToProduction)
        XCTAssertEqual(MeeshyConfig.shared.serverOrigin, Self.production)
        XCTAssertEqual(auth.authToken, "tA")
        XCTAssertEqual(auth.currentUser?.id, Self.alice.id)
        XCTAssertEqual(stub.loginCallCount, loginsBefore, "aucune bascule, d'un environnement à l'autre, ne redemande le mot de passe")
        XCTAssertEqual(auth.savedAccounts.first { $0.id == Self.bob.id }?.serverOrigin, Self.staging)
        XCTAssertEqual(auth.savedAccounts.first { $0.id == Self.alice.id }?.serverOrigin, Self.production)
    }

    // MARK: - Sept sessions gardées en production (#21244)

    private func users(_ prefix: String, _ count: Int) -> [MeeshyUser] {
        (0..<count).map { MeeshyUser(id: "acct-\(prefix)\($0)", username: "\(prefix)\($0)", email: "\(prefix)\($0)@test.io", displayName: nil) }
    }

    private func signInSuccessively(_ users: [MeeshyUser], on origin: String) async {
        for user in users {
            await signIn(user, token: "t-\(user.id)", on: origin)
            await auth.suspendActiveSession()
        }
    }

    func test_login_eighthProductionSession_closesTheLeastRecentlyUsed_andKeepsItListed() async {
        let accounts = users("p", 8)

        await signInSuccessively(accounts, on: Self.production)

        XCTAssertFalse(auth.hasPreservedSession(for: accounts[0].id), "la session la moins récemment utilisée se ferme")
        XCTAssertTrue(accounts.dropFirst().allSatisfy { auth.hasPreservedSession(for: $0.id) }, "les sept autres restent gardées")
        XCTAssertEqual(auth.savedAccounts.count, 8, "le compte reste enregistré : sa reprise demandera le mot de passe")
        let back = await auth.switchAccount(to: accounts[0].id)
        XCTAssertFalse(back)
    }

    func test_login_stagingSessions_areNotCountedInTheProductionLimit() async {
        let production = users("p", 7)
        let staging = users("s", 3)

        await signInSuccessively(production, on: Self.production)
        await signInSuccessively(staging, on: Self.staging)

        XCTAssertTrue((production + staging).allSatisfy { auth.hasPreservedSession(for: $0.id) },
                      "dix sessions gardées, dont sept en production : aucune ne se ferme")
    }

    // MARK: - Déconnexion

    func test_logoutKeepingAccount_listsItButRequiresThePasswordAgain() async {
        await signIn(Self.alice, token: "tA")

        await auth.logout(forgettingAccount: false)

        XCTAssertEqual(auth.savedAccounts.map(\.id), [Self.alice.id])
        XCTAssertFalse(auth.hasPreservedSession(for: Self.alice.id))
        let back = await auth.switchAccount(to: Self.alice.id)
        XCTAssertFalse(back)
    }

    // MARK: - Un compte supprimé pendant une bascule (#10482)

    /// Bob, actif, est supprimé côté passerelle ; Alice est gardée. Pendant que
    /// le retrait démonte la session de Bob, on touche Alice : la bascule
    /// attend la fin du retrait, et ce n'est jamais elle que le retrait démonte.
    func test_retireDeletedActiveAccount_switchingDuringItsExit_endsOnTheKeptAccount() async {
        await signIn(Self.alice, token: "tA")
        await auth.suspendActiveSession()
        await signIn(Self.bob, token: "tB")
        let manager = auth
        let bobId = Self.bob.id
        let retirement = Task { @MainActor in await manager.retireDeletedAccount(userId: bobId) }
        var turns = 0
        while !manager.isLeavingActiveSession, turns < 10_000 {
            turns += 1
            await Task.yield()
        }
        XCTAssertTrue(manager.isLeavingActiveSession, "la bascule part pendant la sortie de la session de Bob")

        let switched = await manager.switchAccount(to: Self.alice.id)
        let retired = await retirement.value

        XCTAssertTrue(retired)
        XCTAssertTrue(switched, "la bascule attend la fin du retrait au lieu d'être démontée par lui")
        XCTAssertEqual(manager.activeAccountId, Self.alice.id)
        XCTAssertEqual(manager.currentUser?.id, Self.alice.id)
        XCTAssertEqual(manager.authToken, "tA")
        XCTAssertTrue(manager.isAuthenticated)
        XCTAssertFalse(manager.isSwitchingAccount)
        XCTAssertFalse(manager.savedAccounts.contains { $0.id == bobId }, "Bob quitte le sélecteur")
        XCTAssertNil(manager.keychain.load(forKey: manager.tokenKey(for: bobId), account: nil), "et le trousseau")
        XCTAssertTrue(manager.hasPreservedSession(for: Self.alice.id))
    }

    /// Pendant le retrait du compte actif, aucune connexion ne se pose : elle
    /// serait démontée par lui.
    func test_retireDeletedActiveAccount_refusesALoginDuringItsExit() async {
        await signIn(Self.alice, token: "tA")
        let manager = auth
        let aliceId = Self.alice.id
        let retirement = Task { @MainActor in await manager.retireDeletedAccount(userId: aliceId) }
        var turns = 0
        while !manager.isLeavingActiveSession, turns < 10_000 {
            turns += 1
            await Task.yield()
        }
        let loginsBefore = stub.loginCallCount

        await signIn(Self.bob, token: "tB")
        _ = await retirement.value

        XCTAssertEqual(stub.loginCallCount, loginsBefore, "la connexion est refusée avant d'atteindre la passerelle")
        XCTAssertNil(manager.activeAccountId)
        XCTAssertFalse(manager.isAuthenticated)
        XCTAssertFalse(manager.isSwitchingAccount)
    }
}

// MARK: - Doubles

private final class AccountSwitchStubAuthService: AuthServiceProviding, @unchecked Sendable {
    private let lock = NSLock()
    var loginResult: Result<LoginResponseData, Error> = .failure(MeeshyError.network(.noConnection))
    private var _rememberDeviceValues: [Bool] = []
    var rememberDeviceValues: [Bool] { lock.withLock { _rememberDeviceValues } }
    var loginCallCount: Int { lock.withLock { _rememberDeviceValues.count } }

    func login(username: String, password: String, rememberDevice: Bool) async throws -> LoginResponseData {
        lock.withLock { _rememberDeviceValues.append(rememberDevice) }
        return try loginResult.get()
    }
    func completeLoginWith2FA(twoFactorToken: String, code: String) async throws -> LoginResponseData { throw MeeshyError.network(.noConnection) }
    func register(request: RegisterRequest) async throws -> LoginResponseData { throw MeeshyError.network(.noConnection) }
    func requestMagicLink(email: String, deviceFingerprint: String?) async throws -> Int { 0 }
    func validateMagicLink(token: String) async throws -> LoginResponseData { throw MeeshyError.network(.noConnection) }
    func requestPasswordReset(email: String) async throws {}
    func resetPassword(token: String, newPassword: String) async throws {}
    func sendPhoneCode(phoneNumber: String) async throws {}
    func verifyPhone(phoneNumber: String, code: String) async throws -> VerifyPhoneResponse { throw MeeshyError.network(.noConnection) }
    func verifyEmail(code: String) async throws {}
    func verifyEmailWithCode(code: String, email: String) async throws {}
    func resendVerificationEmail(email: String) async throws {}
    func confirmEmail(_ request: EmailVerificationRequest) async throws -> LoginResponseData { throw MeeshyError.network(.noConnection) }
    func checkAvailability(username: String?, email: String?, phone: String?) async throws -> AvailabilityResponse { throw MeeshyError.network(.noConnection) }
    func refreshToken(_ currentToken: String, sessionToken: String?) async throws -> LoginResponseData { throw MeeshyError.network(.noConnection) }
    func me() async throws -> MeeshyUser { throw MeeshyError.network(.noConnection) }
    func logout() async {}
}

private final class AccountSwitchKeychain: KeychainStoring, @unchecked Sendable {
    private let lock = NSLock()
    private var store: [String: String] = [:]

    func save(_ value: String, forKey key: String, account: String?) throws { lock.withLock { store[key] = value } }
    func load(forKey key: String, account: String?) -> String? { lock.withLock { store[key] } }
    func delete(forKey key: String, account: String?) { lock.withLock { _ = store.removeValue(forKey: key) } }
    func saveAsync(_ value: String, forKey key: String, account: String?) async throws { try save(value, forKey: key, account: account) }
    func loadAsync(forKey key: String, account: String?) async -> String? { load(forKey: key, account: account) }
}
