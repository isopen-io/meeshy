import Combine
import CryptoKit
import MeeshySDK
import MeeshyUI
import SwiftUI
import UIKit
import XCTest
@testable import Meeshy

/// La réponse de validation s'est perdue (#26055) : le message est peut-être gardé. L'app le dit, repart avec le MÊME
/// brouillon, et n'oublie jamais l'issue en silence.
@MainActor
final class KernelKeptDoubtTests: XCTestCase {
    private let vault = KernelKeptVaultTests()

    func test_lostAnswer_saysItMayBeKept_andTheRetryKeepsItOnce() async throws {
        let scene = try await doubted()

        XCTAssertEqual(scene.announcer.stops.map(\.message), [KernelKeptCopy.maybeKept])
        XCTAssertTrue(scene.announcer.refusals.isEmpty)
        scene.announcer.stops.first?.retry()
        XCTAssertTrue(scene.retried.parcels.first?.draft === scene.parcel.draft, "le même brouillon")

        await scene.keeper.keep(scene.parcel, with: try await opened(scene.gateway, scene.master)).value

        XCTAssertEqual(scene.announcer.kept.count, 1)
        let rows = await scene.gateway.rows, committed = await scene.gateway.committed
        XCTAssertEqual(rows.count, 1)
        XCTAssertEqual(committed.count, 1)
        XCTAssertTrue(isNone(scene.keeper.pending(messageId: "m1")), "gardé, le doute est levé")
    }

    /// Une coupure avant la validation ne laisse aucun doute : la raison se dit telle quelle.
    func test_cutBeforeTheCommit_isNoDoubt() async throws {
        let scene = try await doubted(cutsUploads: true)

        XCTAssertEqual(scene.announcer.stops.count, 1)
        XCTAssertNotEqual(scene.announcer.stops.first?.message, KernelKeptCopy.maybeKept)
        XCTAssertTrue(isNone(scene.keeper.pending(messageId: "m1")))
    }

    /// Le toast est parti, l'utilisateur refait le geste : la feuille reçoit le brouillon tenu, rien ne se recompose.
    func test_sameGestureAgain_takesTheHeldDraft_withoutPreparingAnother() async throws {
        let scene = try await doubted()
        scene.announcer.stops = []
        let coordinator = MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        var prepared = 0

        await coordinator.keepInKernel(messageId: "m1", keeper: scene.keeper) { _ in
            prepared += 1
            return .refused("ne se prépare pas")
        }

        XCTAssertEqual(prepared, 0)
        XCTAssertTrue(coordinator.kernelBatch?.message?.draft === scene.parcel.draft)
        XCTAssertEqual(coordinator.kernelBatch?.isRetry, true)
    }

    func test_anotherMessage_isPreparedAsUsual() async throws {
        let scene = try await doubted()
        let coordinator = MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        let other = try KernelKeptVaultTests.parcel()

        await coordinator.keepInKernel(messageId: "m2", keeper: scene.keeper) { _ in .ready(other) }

        XCTAssertTrue(coordinator.kernelBatch?.message?.draft === other.draft)
        XCTAssertEqual(coordinator.kernelBatch?.isRetry, false)
        guard case .doubtful = scene.keeper.pending(messageId: "m1") else { return XCTFail("le doute du premier reste tenu") }
    }

    func test_sameGesture_whileItIsBeingKept_opensNothing() async throws {
        let gateway = FakeKeptGateway(), master = KernelCrypto.randomKey()
        let keeper = Self.keeper(Announcer(), Retried())
        let coordinator = MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { _ in false }, account: { KernelKeptVaultTests.account })
        await gateway.whileCommitting {
            await coordinator.keepInKernel(messageId: "m1", keeper: keeper) { _ in .refused("ne se prépare pas") }
        }

        await keeper.keep(try KernelKeptVaultTests.parcel(), with: try await opened(gateway, master)).value

        XCTAssertNil(coordinator.kernelBatch)
        XCTAssertEqual(coordinator.lastOutcome, .failed(KernelKeptCopy.inProgress))
    }

    // MARK: - Ce qui s'oublie se dit

    func test_forgottenDoubt_isSaid_exceptToAnotherAccount() async throws {
        let locked = NotificationCenter(), away = NotificationCenter(), remote = NotificationCenter()
        let accounts = PassthroughSubject<String?, Never>()
        let exits: [(name: String, center: NotificationCenter, says: Bool, leave: @MainActor (KernelBackgroundKeep) async -> Void)] = [
            ("verrouillage", locked, true, { _ in locked.post(name: .kernelLockedHere, object: nil) }),
            ("arrière-plan", away, true, { _ in away.post(name: UIApplication.didEnterBackgroundNotification, object: nil) }),
            ("autre appareil", remote, true, { _ in remote.post(name: .kernelStateChanged, object: nil) }),
            ("autre compte", NotificationCenter(), false, { _ in accounts.send("compte-b") }),
            ("déconnexion", NotificationCenter(), false, { keeper in await keeper.endBeforeSignOut() })
        ]
        for exit in exits {
            let scene = try await doubted(center: exit.center, accounts: accounts.eraseToAnyPublisher())

            await exit.leave(scene.keeper)

            XCTAssertEqual(scene.announcer.refusals, exit.says ? [KernelKeptCopy.unconfirmed] : [], exit.name)
            XCTAssertTrue(isNone(scene.keeper.pending(messageId: "m1")), exit.name)
            scene.announcer.stops.first?.retry()
            XCTAssertTrue(scene.retried.parcels.isEmpty, exit.name)
        }
    }

    /// Quitter une page My Kernel jamais ouverte ne verrouille rien : le doute reste tenu.
    func test_leavingAKernelNeverOpened_forgetsNothing() async throws {
        let scene = try await doubted(center: .default)
        let closed = KernelVaultModel(service: MockKernelService(status: try KernelKeptVaultTests.status()), opaque: MockKernelOpaque(exportKey: ""),
                                      backgroundTasks: RecordingBackgroundTasks())

        await closed.lock()

        XCTAssertTrue(scene.announcer.refusals.isEmpty)
        guard case .doubtful = scene.keeper.pending(messageId: "m1") else { return XCTFail("oublié") }
    }

    func test_lockingAnOpenKernel_forgetsAndSaysIt() async throws {
        let scene = try await doubted(center: .default)

        await (try await opened(FakeKeptGateway(), KernelCrypto.randomKey())).lock()

        XCTAssertEqual(scene.announcer.refusals, [KernelKeptCopy.unconfirmed])
    }

    /// Changer son code ICI fait revenir un écho : ce n'est pas un autre appareil.
    func test_echoOfAnActionDoneHere_forgetsNothing() async throws {
        let scene = try await doubted()
        let origin = try await opened(FakeKeptGateway(), KernelCrypto.randomKey()).expectOwnEcho("code-changed")

        scene.keeper.stateChanged(KernelStateEvent(reason: "code-changed", epoch: 2, at: Date(), origin: origin))

        XCTAssertTrue(scene.announcer.refusals.isEmpty)
        guard case .doubtful = scene.keeper.pending(messageId: "m1") else { return XCTFail("oublié") }
    }

    /// Deux issues inconnues pendant l'absence : les deux se disent au retour, au même compte.
    func test_toasts_whileAway_everyOutcomeIsSaidOnReturn() {
        let center = NotificationCenter()
        var shown: [String] = [], account = "a", away = true
        let toasts = KernelKeepToasts(isAway: { away }, account: { account }, center: center, show: { shown.append($0) })

        ["média", "message", "média"].forEach(toasts.refused)
        XCTAssertTrue(shown.isEmpty)
        away = false
        center.post(name: UIApplication.didBecomeActiveNotification, object: nil)
        XCTAssertEqual(shown, ["média\nmessage"])

        away = true
        toasts.refused("du compte a")
        account = "b"
        center.post(name: UIApplication.didBecomeActiveNotification, object: nil)
        XCTAssertEqual(shown.count, 1)
    }

    /// Une garde coupée par l'arrière-plan se dit AU RETOUR, avec « Réessayer » ; montrée en absence, personne ne la voyait (#22949).
    func test_toasts_stoppedWhileAway_offersToRetryOnReturn_toTheSameAccountOnly() {
        let center = NotificationCenter()
        var shown: [String] = [], offered: [String] = [], retries = 0, account = "a", away = true
        let toasts = KernelKeepToasts(isAway: { away }, account: { account }, center: center, show: { shown.append($0) },
                                      offer: { toast, retry in offered.append(toast.message); retry() })
        func comeBack() {
            away = false
            center.post(name: UIApplication.didBecomeActiveNotification, object: nil)
            away = true
        }

        toasts.refused("un doute")
        toasts.stopped("interrompue", retry: { retries += 1 })
        XCTAssertTrue(offered.isEmpty, "personne ne regarde")
        comeBack()
        XCTAssertEqual(offered, [KernelKeepCopy.stoppedToast("un doute\ninterrompue").message])
        XCTAssertEqual(retries, 1)
        XCTAssertTrue(shown.isEmpty, "un seul toast tient à l'écran")

        toasts.stopped("oubliée", retry: { retries += 1 })
        toasts.retryWithdrawn()
        comeBack()
        toasts.stopped("du compte a", retry: { retries += 1 })
        account = "b"
        comeBack()
        XCTAssertEqual([offered.count, retries], [1, 1])
    }

    /// La feuille du second essai fermée sans code : le brouillon retourne attendre, et l'app le redit.
    func test_retrySheet_closed_givesTheDoubtBack() async throws {
        let scene = try await doubted()
        scene.announcer.stops.first?.retry()
        scene.announcer.stops = []

        try await present(scene) { controller, _ in controller.dismiss(animated: false) }

        XCTAssertEqual(scene.announcer.stops.map(\.message), [KernelKeptCopy.maybeKept])
        guard case .doubtful(let held) = scene.keeper.pending(messageId: "m1") else { return XCTFail("oublié") }
        XCTAssertTrue(held.draft === scene.parcel.draft)
    }

    /// L'écran qui portait la feuille est démonté sous elle : le doute reste tenu, sans un mot, et le geste refait le reprend.
    func test_retrySheet_goneWithItsHost_holdsTheDoubtInSilence() async throws {
        let scene = try await doubted()
        scene.announcer.stops.first?.retry()
        scene.announcer.stops = []

        try await present(scene, isStillAsked: { true }) { controller, _ in controller.dismiss(animated: false) }

        XCTAssertTrue(scene.announcer.stops.isEmpty)
        XCTAssertTrue(scene.announcer.refusals.isEmpty)
        guard case .doubtful(let held) = scene.keeper.pending(messageId: "m1") else { return XCTFail("oublié") }
        XCTAssertTrue(held.draft === scene.parcel.draft)
    }

    func test_retrySheet_accountChanged_forgetsWithoutAWord() async throws {
        let scene = try await doubted()
        scene.announcer.stops.first?.retry()
        scene.announcer.stops = []

        try await present(scene) { _, accounts in accounts.send("compte-b") }

        XCTAssertTrue(scene.announcer.stops.isEmpty)
        XCTAssertTrue(scene.announcer.refusals.isEmpty)
        XCTAssertTrue(isNone(scene.keeper.pending(messageId: "m1")))
        let after = await (try opened(FakeKeptGateway(), KernelCrypto.randomKey())).keep(scene.parcel)
        XCTAssertNotEqual(after, .kept(id: "k0"), "le texte a quitté la mémoire")
    }

    // MARK: - Fabriques

    private struct Doubted {
        let keeper: KernelBackgroundKeep
        let announcer: Announcer
        let retried: Retried
        let gateway: FakeKeptGateway
        let master: SymmetricKey
        let parcel: KernelKeptParcel
    }

    private final class Announcer: KernelKeepAnnouncing {
        nonisolated deinit {}
        var kept: [FeedbackToast] = []
        var stops: [(message: String, retry: () -> Void)] = []
        var refusals: [String] = []
        func adding() {}
        func kept(_ toast: FeedbackToast) { kept.append(toast) }
        func stopped(_ message: String, retry: @escaping () -> Void) { stops.append((message, retry)) }
        func retryWithdrawn() {}
        func refused(_ message: String) { refusals.append(message) }
    }

    private final class Retried {
        nonisolated deinit {}
        var parcels: [KernelKeptParcel] = []
    }

    private static func keeper(_ announcer: Announcer, _ retried: Retried, center: NotificationCenter = NotificationCenter(),
                               accounts: AnyPublisher<String?, Never> = Empty().eraseToAnyPublisher()) -> KernelBackgroundKeep {
        KernelBackgroundKeep(announcer: announcer, retry: { _ in }, center: center, owner: { KernelKeptVaultTests.account },
                             accounts: accounts, sessionEnding: nil, retryMessage: { retried.parcels.append($0) })
    }

    private func doubted(center: NotificationCenter = NotificationCenter(), accounts: AnyPublisher<String?, Never> = Empty().eraseToAnyPublisher(),
                         cutsUploads: Bool = false) async throws -> Doubted {
        let gateway = FakeKeptGateway(), master = KernelCrypto.randomKey()
        let announcer = Announcer(), retried = Retried()
        let keeper = Self.keeper(announcer, retried, center: center, accounts: accounts)
        let parcel = try KernelKeptVaultTests.parcel()
        if cutsUploads { await gateway.failUploads(20) } else { await gateway.loseCommitAnswer() }
        await keeper.keep(parcel, with: try await opened(gateway, master)).value
        return Doubted(keeper: keeper, announcer: announcer, retried: retried, gateway: gateway, master: master, parcel: parcel)
    }

    private func opened(_ gateway: FakeKeptGateway, _ master: SymmetricKey) async throws -> KernelVaultModel {
        try await vault.openedModel(gateway: gateway, masterKey: master).0
    }

    private func isNone(_ pending: KernelBackgroundKeep.Pending) -> Bool {
        if case .none = pending { true } else { false }
    }

    private func present(_ scene: Doubted, isStillAsked: @escaping @MainActor () -> Bool = { false }, act: @MainActor (UIViewController, PassthroughSubject<String?, Never>) async -> Void) async throws {
        let accounts = PassthroughSubject<String?, Never>()
        let model = KernelVaultModel(service: MockKernelService(status: try KernelKeptVaultTests.status()), opaque: MockKernelOpaque(exportKey: ""),
                                     thumbnails: KernelThumbnailCache(), backgroundTasks: RecordingBackgroundTasks(), keptService: scene.gateway,
                                     keptAvailability: KernelKeptVaultTests.availability(), account: { KernelKeptVaultTests.account })
        let sheet = UIHostingController(rootView: KernelKeepSheet(batch: KernelKeepBatch(items: [], message: scene.parcel, isRetry: true, owner: KernelKeptVaultTests.account), model: model,
                                                                  accounts: accounts.eraseToAnyPublisher(),
                                                                  keeper: scene.keeper, isStillAsked: isStillAsked))
        let windowScene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = UIViewController()
        window.makeKeyAndVisible()
        window.rootViewController?.present(sheet, animated: false)
        try await Task.sleep(for: .milliseconds(500))
        await act(sheet, accounts)
        try await Task.sleep(for: .milliseconds(500))
        window.rootViewController?.dismiss(animated: false)
        window.isHidden = true
    }
}
