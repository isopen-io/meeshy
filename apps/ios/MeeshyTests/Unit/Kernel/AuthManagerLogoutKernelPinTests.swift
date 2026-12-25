import Foundation
import XCTest
@testable import MeeshySDK

/// #25158 — une déconnexion efface ce que l'appareil retenait pour ajouter au Kernel sans code ; changer de compte ne l'efface pas.
/// Ici et non dans le SDK : une sortie de session touche le centre de notifications, que seul un hôte d'application résout.
@MainActor
final class AuthManagerLogoutKernelPinTests: XCTestCase {

    private var originalKeychain: (any KeychainStoring)!
    private var originalUser: MeeshyUser?
    private var originalIsAuthenticated = false
    private var originalAuthToken: String?

    override func setUp() async throws {
        try await super.setUp()
        originalUser = AuthManager.shared.currentUser
        originalIsAuthenticated = AuthManager.shared.isAuthenticated
        originalAuthToken = APIClient.shared.authToken
        originalKeychain = AuthManager.shared.keychain
        AuthManager.shared.keychain = PerAccountKeychain()
        // L'app hôte a pu reprendre une session au lancement : `applySession` refuserait d'en poser une autre par-dessus.
        AuthManager.shared.isAuthenticated = false
        AuthManager.shared.currentUser = nil
    }

    override func tearDown() async throws {
        AuthManager.shared.keychain = originalKeychain
        AuthManager.shared.currentUser = originalUser
        AuthManager.shared.isAuthenticated = originalIsAuthenticated
        APIClient.shared.authToken = originalAuthToken
        try await super.tearDown()
    }

    private func openSession(_ id: String) throws -> KernelDepositPinKeychain {
        let user = MeeshyUser(id: id, username: id, email: "\(id)@test.com", role: "USER", systemLanguage: "fr",
                              createdAt: "2024-01-01T00:00:00.000Z", updatedAt: "2024-01-01T00:00:00.000Z")
        try AuthManager.shared.applySession(token: "jeton", sessionToken: "session", user: user)
        let pins = KernelDepositPinKeychain(keychain: AuthManager.shared.keychain)
        var pin = KernelDepositPin()
        pin.setting = KernelDepositPin.Setting(seal: "s", requiresCode: true, version: 1)
        try pins.save(pin, for: id)
        try pins.save(pin, for: "un-autre")
        return pins
    }

    func test_logout_erasesThePinOfThisAccountOnly() async throws {
        let pins = try openSession("compte-a")
        await AuthManager.shared.logout()
        XCTAssertNil(pins.pin(for: "compte-a"))
        XCTAssertNotNil(pins.pin(for: "un-autre"))
    }

    func test_leavingAnAccountWithoutEndingItsSession_keepsItsPin() async throws {
        let pins = try openSession("compte-a")
        await AuthManager.shared.leaveActiveSession(endingIt: false)
        XCTAssertNotNil(pins.pin(for: "compte-a"))
    }
}

private final class PerAccountKeychain: KeychainStoring, @unchecked Sendable {
    private let lock = NSLock()
    private var values: [String: String] = [:]

    private func name(_ key: String, _ account: String?) -> String { "\(account ?? "")|\(key)" }
    func save(_ value: String, forKey key: String, account: String?) throws { lock.withLock { values[name(key, account)] = value } }
    func load(forKey key: String, account: String?) -> String? { lock.withLock { values[name(key, account)] } }
    func delete(forKey key: String, account: String?) { lock.withLock { values[name(key, account)] = nil } }
    func saveAsync(_ value: String, forKey key: String, account: String?) async throws { try save(value, forKey: key, account: account) }
    func loadAsync(forKey key: String, account: String?) async -> String? { load(forKey: key, account: account) }
}
