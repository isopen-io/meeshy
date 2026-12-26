import Combine
import Foundation
import SwiftUI
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #25158 — une déconnexion efface ce que l'appareil retenait pour ajouter au Kernel sans code ; changer de compte ne l'efface pas,
/// mais révoque la session du Kernel sous le jeton du compte qui sort (#23677).
/// Ici et non dans le SDK : une sortie de session touche le centre de notifications, que seul un hôte d'application résout.
@MainActor
final class AuthManagerLogoutKernelPinTests: XCTestCase {

    private var originalKeychain: (any KeychainStoring)!
    private var originalUser: MeeshyUser?
    private var originalActiveUserId: String?
    private var originalIsAuthenticated = false
    private var originalAuthToken: String?

    override func setUp() async throws {
        try await super.setUp()
        originalUser = AuthManager.shared.currentUser
        originalIsAuthenticated = AuthManager.shared.isAuthenticated
        originalAuthToken = APIClient.shared.authToken
        originalKeychain = AuthManager.shared.keychain
        originalActiveUserId = AuthManager.shared.activeUserId
        AuthManager.shared.keychain = PerAccountKeychain()
        // L'app hôte a pu reprendre une session au lancement : `applySession` refuserait d'en poser une autre par-dessus.
        AuthManager.shared.isAuthenticated = false
        AuthManager.shared.currentUser = nil
    }

    override func tearDown() async throws {
        AuthManager.shared.keychain = originalKeychain
        AuthManager.shared.activeUserId = originalActiveUserId
        AuthManager.shared.currentUser = originalUser
        AuthManager.shared.isAuthenticated = originalIsAuthenticated
        APIClient.shared.authToken = originalAuthToken
        AuthManager.shared.acknowledgeSessionRevocationNotice()
        try await super.tearDown()
    }

    private func openSession(_ id: String) throws -> KernelDepositPinKeychain {
        // Une bascule garde `isAuthenticated` levé : au tour suivant, la même garde refuserait la nouvelle session.
        AuthManager.shared.isAuthenticated = false
        AuthManager.shared.currentUser = nil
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

    // MARK: - #23677 — la bascule révoque la session du Kernel sous le compte qui sort

    /// Le crochet tourne après la garde, dans l'ordre d'inscription : ce qu'il voit est l'état juste avant que le jeton ne s'efface.
    func test_switchingAccountDuringAKeep_revokesTheKernelSession_whileTheTokenStillLives() async throws {
        _ = try openSession("compte-a")
        let (model, service) = try await openedKernel()
        let keeper = KernelBackgroundKeep(center: NotificationCenter(), owner: { "compte-a" }, accounts: Empty<String?, Never>().eraseToAnyPublisher(),
                                          sessionEnding: nil, released: { _ in })
        let witness = ExitWitness(of: service)
        await service.hold(.uploadPart)
        let media = KernelIncoming(data: Data(repeating: 3, count: 32), name: "plage.jpg", mimeType: "image/jpeg", category: .image, source: "conversation")
        let keeping = keeper.keep([media], from: 0, with: model)
        await service.untilWaiting(at: .uploadPart)

        await AuthManager.shared.leaveActiveSession(endingIt: false)

        XCTAssertEqual(witness.seen, [ExitWitness.Seen(token: "jeton", revoked: ["session-1"])])
        XCTAssertNil(APIClient.shared.authToken)
        XCTAssertFalse(model.isReadable(.image))
        await service.release(.uploadPart)
        await keeping.value
        XCTAssertFalse(keeper.isKeeping)
    }

    func test_switchingAccount_revokesAKernelHeldForTheChats_whileTheTokenStillLives() async throws {
        _ = try openSession("compte-a")
        let (model, service) = try await openedKernel()
        let lingering = KernelLingering(center: NotificationCenter(), accounts: Empty<String?, Never>().eraseToAnyPublisher(), sessionEnding: nil)
        let witness = ExitWitness(of: service)
        lingering.leave(model, stay: .fiveMinutes)

        await AuthManager.shared.leaveActiveSession(endingIt: false)

        XCTAssertEqual(witness.seen, [ExitWitness.Seen(token: "jeton", revoked: ["session-1"])])
        XCTAssertFalse(model.isOpen)
        XCTAssertFalse(lingering.isHolding)
    }

    /// La bannière d'un autre compte touchée pendant que le Kernel est à l'écran : personne ne l'avait quitté.
    func test_leavingTheAccount_revokesAKernelOpenOnScreen_whileTheTokenStillLives() async throws {
        for ending in [false, true] {
            _ = try openSession("compte-a")
            let (model, service) = try await openedKernel()
            let witness = ExitWitness(of: service, on: ending ? .shared : .suspending)

            await AuthManager.shared.leaveActiveSession(endingIt: ending)

            XCTAssertEqual(witness.seen, [ExitWitness.Seen(token: "jeton", revoked: ["session-1"])], "session finie : \(ending)")
            XCTAssertFalse(model.isOpen)
        }
    }

    /// Le serveur révoque la session, par le vrai chemin : aucun crochet de sortie ne passe, le Kernel se referme quand même.
    func test_aSessionRevokedByTheServer_closesAKernelOpenOnScreen() async throws {
        _ = try openSession("compte-a")
        let (model, _) = try await openedKernel()
        XCTAssertNotNil(model.masterKeyIfOpen)

        AuthManager.shared.handleSessionRevoked()

        XCTAssertNil(model.masterKeyIfOpen)
        XCTAssertFalse(model.isOpen)
    }

    func test_everyExit_closesTheScreensOfTheKernel() async {
        var closed = 0
        let hooks = SessionEndingHooks()
        let sut = KernelRevocations(exits: [hooks], closeScreens: { closed += 1 })

        await sut.leaveAll()

        XCTAssertEqual(closed, 1)
    }

    /// La sortie oublie d'abord ce qui attendait un nouvel essai : « Réessayer » ne rouvre rien pendant qu'elle s'achève.
    func test_leavingTheAccount_forgetsAtOnceWhatWaitedForARetry() async throws {
        _ = try openSession("compte-a")
        defer { FeedbackToastManager.shared.dismiss() }
        var shared = KernelIncoming(data: Data(repeating: 3, count: 32), name: "plage.jpg", mimeType: "image/jpeg", category: .image, source: "files")
        shared.sharedPiece = KernelSharedPiece(shareId: "partage-1", id: "partage-1/plage.jpg")
        KernelBackgroundKeep.shared.offerAgain(KernelKeepBatch(items: [shared], isRetry: true, owner: "compte-a"))
        XCTAssertTrue(KernelBackgroundKeep.shared.holds(share: "partage-1"))
        XCTAssertNotNil(FeedbackToastManager.shared.onTapAction)

        await KernelRevocations.shared.leaveAll()

        XCTAssertFalse(KernelBackgroundKeep.shared.holds(share: "partage-1"))
        XCTAssertNil(FeedbackToastManager.shared.onTapAction)
    }

    /// Une ouverture en vol quand le compte change : la session qui arrive trop tard se révoque sous le même jeton.
    func test_switchingAccountDuringAnUnlock_revokesTheLateSession_whileTheTokenStillLives() async throws {
        _ = try openSession("compte-a")
        let (model, service) = try await openedKernel()
        await model.leave().value
        await service.hold(.unlockFinish)
        let unlocking = Task { await model.unlock(code: "code-du-kernel-1") }
        await service.untilWaiting(at: .unlockFinish)
        let witness = ExitWitness(of: service)

        let leaving = Task { await AuthManager.shared.leaveActiveSession(endingIt: false) }
        try await Task.sleep(for: .milliseconds(50))
        await service.release(.unlockFinish)
        await leaving.value
        _ = await unlocking.value

        XCTAssertEqual(witness.seen, [ExitWitness.Seen(token: "jeton", revoked: ["session-1", "session-1"])])
        XCTAssertFalse(model.isOpen)
    }

    /// Un réseau qui avale les paquets ne bloque ni la bascule ni la déconnexion : la révocation retenue s'annule.
    func test_leavingTheAccount_onAStalledNetwork_endsAnyway() async throws {
        for ending in [false, true] {
            _ = try openSession("compte-a")
            let (model, service) = try await openedKernel()
            let lingering = KernelLingering(center: NotificationCenter(), accounts: Empty<String?, Never>().eraseToAnyPublisher())
            await service.hold(.lock)
            lingering.leave(model, stay: .fiveMinutes)
            let left = expectation(description: "sortie, session finie : \(ending)")

            let leaving = Task {
                await AuthManager.shared.leaveActiveSession(endingIt: ending)
                left.fulfill()
            }
            await fulfillment(of: [left], timeout: 20)
            await service.release(.lock)
            await leaving.value

            XCTAssertNil(APIClient.shared.authToken)
            XCTAssertFalse(model.isOpen)
        }
    }

    // MARK: - #26517 — la feuille « Ajouter au Kernel » suit le compte de l'ajout

    func test_activeAccounts_sayTheAccount_beforeItsProfileIsRead() async throws {
        _ = try openSession("compte-a")
        let profile = AuthManager.shared.currentUser
        AuthManager.shared.currentUser = nil
        var said: [String?] = []
        let watch = KernelBackgroundKeep.activeAccounts().sink { said.append($0) }
        defer { watch.cancel() }
        XCTAssertEqual(said, ["compte-a"], "le profil n'est pas lu, le compte est là")

        AuthManager.shared.currentUser = profile
        XCTAssertEqual(said, ["compte-a"], "un profil enfin lu n'est pas un autre compte")

        await AuthManager.shared.leaveActiveSession(endingIt: false)
        _ = try openSession("compte-b")
        XCTAssertEqual(said, ["compte-a", nil, "compte-b"])
    }

    /// Au lancement, le compte est actif avant que son profil soit lu : la feuille reste. Le compte qui sort, ou qui
    /// change, la ferme toujours.
    func test_keepSheet_profileNotReadYet_staysOpen_untilItsAccountLeaves() async throws {
        for switches in [false, true] {
            _ = try openSession("compte-a")
            AuthManager.shared.currentUser = nil
            let (model, _) = try closedKernel()
            let keeper = KernelBackgroundKeep(center: NotificationCenter(), accounts: Empty<String?, Never>().eraseToAnyPublisher(),
                                              sessionEnding: nil, sessionSuspending: nil, released: { _ in })
            let photos = ["plage.jpg", "port.jpg"].map {
                KernelIncoming(data: Data(repeating: 3, count: 32), name: $0, mimeType: "image/jpeg", category: .image, source: "conversation")
            }
            var closings = 0
            let sheet = KernelKeepSheet(batch: KernelKeepBatch(items: photos, owner: AuthManager.shared.activeAccountId), model: model,
                                        keeper: keeper, onClose: { closings += 1 })
            let screen = RenderedScreen(Color.clear.sheet(isPresented: .constant(true)) { sheet }.environment(\.scenePhase, .active))
            try await Task.sleep(for: .milliseconds(1_200))
            XCTAssertTrue(screen.says(KernelKeepCopy.mediaCount(2)))
            XCTAssertEqual(closings, 0, "le profil pas encore lu n'est pas un changement de compte")

            if switches {
                await AuthManager.shared.leaveActiveSession(endingIt: false)
                _ = try openSession("compte-b")
            } else {
                await AuthManager.shared.logout()
            }
            for _ in 0..<40 where closings == 0 { try await Task.sleep(for: .milliseconds(50)) }

            XCTAssertGreaterThan(closings, 0, switches ? "un autre compte" : "la déconnexion")
            XCTAssertFalse(keeper.isKeeping)
            screen.dismount()
        }
    }

    private func closedKernel() throws -> (KernelVaultModel, MockKernelService) {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3),
                                        grant: try KernelPanelLockTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey(),
                                                                              ownCode: [], target: "VAULT"))
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks(), account: { "compte-a" })
        return (model, service)
    }

    private func openedKernel() async throws -> (KernelVaultModel, MockKernelService) {
        let (model, service) = try closedKernel()
        let outcome = await model.unlock(code: "code-du-kernel-1")
        XCTAssertEqual(outcome, .opened)
        return (model, service)
    }
}

/// Ce qu'on voit du compte qui sort, une fois passés les crochets inscrits avant lui.
@MainActor
private final class ExitWitness {
    struct Seen: Equatable {
        let token: String?
        let revoked: [String]
    }

    nonisolated deinit {}
    private(set) var seen: [Seen] = []

    init(of service: MockKernelService, on exit: SessionEndingHooks = .suspending) {
        exit.add { [weak self] in
            let revoked = await service.lockedSessions
            self?.seen.append(Seen(token: APIClient.shared.authToken, revoked: revoked))
        }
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
