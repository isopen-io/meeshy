import CryptoKit
import MeeshySDK
import SwiftUI
import UIKit
import XCTest
@testable import Meeshy

/// #26091 — effacer le Kernel : le mot de passe du compte, vérifié par le serveur, et une proposition qui n'attend pas
/// l'attaquant dès les premiers échecs.
@MainActor
final class KernelEraseTests: XCTestCase {
    func test_erase_sendsTheAccountPassword_andForgetsTheKeys() async throws {
        let (model, service) = try await opened()

        let outcome = await model.destroy(accountPassword: "mot-de-passe-du-compte")

        XCTAssertEqual(outcome, .erased)
        let passwords = await service.erasePasswords
        XCTAssertEqual(passwords, ["mot-de-passe-du-compte"])
        XCTAssertFalse(model.isOpen)
    }

    func test_erase_wrongPassword_erasesNothing_andSaysIt() async throws {
        let (model, service) = try await opened()
        await service.refuseErase(with: .invalidPassword)

        let outcome = await model.destroy(accountPassword: "faux")

        XCTAssertEqual(outcome, .refused)
        XCTAssertTrue(model.isOpen)
        XCTAssertEqual(model.lastError, KernelVaultModel.message(for: KernelServiceError.invalidPassword))
    }

    func test_erase_accountWithoutPassword_leadsToCreatingOne() async throws {
        let (model, service) = try await opened()
        await service.refuseErase(with: .passwordNotSet)

        let outcome = await model.destroy(accountPassword: "peu importe")

        XCTAssertEqual(outcome, .needsPassword)
        XCTAssertTrue(model.isOpen)
        XCTAssertNil(model.lastError)
    }

    func test_erase_tooManyAttempts_saysHowLongToWait() {
        let generic = KernelVaultModel.message(for: KernelServiceError.server(status: 500))
        let timed = KernelVaultModel.message(for: KernelServiceError.tooManyPasswordAttempts(retryAfter: 1_800))
        let later = KernelVaultModel.message(for: KernelServiceError.tooManyPasswordAttempts(retryAfter: nil))

        XCTAssertTrue(timed.contains(MediaFormat.duration(1_800, style: .approximate)), timed)
        XCTAssertEqual(Set([generic, timed, later]).count, 3)
        XCTAssertEqual(later, KernelVaultModel.message(for: KernelServiceError.tooManyPasswordAttempts(retryAfter: 0)))
    }

    /// L'effacement indisponible n'annonce pas que tout le Kernel l'est.
    func test_erase_unavailable_isNotTheWholeKernel() {
        XCTAssertNotEqual(KernelVaultModel.message(for: KernelServiceError.destroyUnavailable),
                          KernelVaultModel.message(for: KernelServiceError.unavailable))
    }

    // MARK: - Recréer après un effacement (#26093)

    /// L'époque lue au début repart telle quelle : un Kernel effacé entre-temps fait refuser la création, et la suivante
    /// repart d'une époque neuve.
    func test_create_sendsBackTheEpochItStartedWith_andAFreshOneAfterARefusal() async throws {
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3),
                                        grant: try KernelVaultModelTests.grant(exportKey: Data(count: 64), masterKey: KernelCrypto.randomKey()))
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: Data(count: 64).base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks())
        await service.serveSetupEpochs([4, 5, nil])
        await service.failSetupFinish(with: KernelServiceError.invalid(code: "KERNEL_INVALID_INPUT"))

        let refused = await model.create(code: "code-du-kernel-1")
        await service.failSetupFinish(with: nil)
        let created = await model.create(code: "code-du-kernel-1")
        _ = await model.create(code: "code-du-kernel-1")

        XCTAssertEqual(refused, .failed)
        XCTAssertEqual(created, .created)
        let epochs = await service.finishedEpochs
        XCTAssertEqual(epochs, [4, 5, nil])
    }

    // MARK: - L'écran

    /// Le mot ET le mot de passe : tant qu'il en manque un, le bouton ne fait rien.
    func test_confirm_withoutTheWordOrThePassword_sendsNothing() async throws {
        let (model, service) = try await opened()
        let screen = RenderedScreen(KernelDestroyConfirmView(model: model, accountHasPassword: { true }).environment(\.scenePhase, .active))
        defer { screen.dismount() }
        try await Task.sleep(for: .milliseconds(500))
        let confirm = String(localized: "kernel.destroy.confirm")

        screen.activate(labeled: confirm, borne: 1)
        try await Task.sleep(for: .milliseconds(300))
        var sent = await service.erasePasswords
        XCTAssertEqual(sent, [], "champs vides")

        let password = try XCTUnwrap(Self.fields(in: screen.root.window ?? screen.root).last)
        password.becomeFirstResponder()
        password.insertText("mot-de-passe-du-compte")
        password.resignFirstResponder()
        try await Task.sleep(for: .milliseconds(300))
        screen.activate(labeled: confirm, borne: 1)
        try await Task.sleep(for: .milliseconds(300))
        sent = await service.erasePasswords
        XCTAssertEqual(sent, [], "le mot à taper manque")
    }

    /// Le mot de passe vient d'être créé et la relecture échoue : l'écran le demande, il ne propose pas d'en créer un autre.
    func test_passwordState_unknownAfterCreatingOne_asksForIt() async throws {
        let (model, _) = try await opened()
        var answers: [Bool?] = [false, nil]
        let view = KernelDestroyConfirmView(model: model, accountHasPassword: { answers.isEmpty ? nil : answers.removeFirst() })
        let create = String(localized: "kernel.destroy.createPassword"), confirm = String(localized: "kernel.destroy.confirm")
        let screen = RenderedScreen(view.environment(\.scenePhase, .active))
        defer { screen.dismount() }
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertTrue(screen.activate(labeled: create))
        let host = try XCTUnwrap(screen.root.window?.rootViewController)
        let presented = await screen.waitUntil { host.presentedViewController.map { !$0.isBeingPresented } ?? false }
        XCTAssertTrue(presented, "la création du mot de passe s'ouvre")

        host.dismiss(animated: false)
        _ = await screen.waitUntil { screen.says(confirm) && Self.fields(in: screen.root.window ?? screen.root).count == 2 }

        XCTAssertTrue(screen.says(confirm))
        XCTAssertEqual(Self.fields(in: screen.root.window ?? screen.root).count, 2, "le mot et le mot de passe")
    }

    /// Les champs, de haut en bas.
    static func fields(in view: UIView) -> [UITextField] {
        let own = (view as? UITextField).map { [$0] } ?? []
        return (own + view.subviews.flatMap { fields(in: $0) })
            .sorted { $0.convert($0.bounds, to: nil).minY < $1.convert($1.bounds, to: nil).minY }
    }

    private func opened() async throws -> (KernelVaultModel, MockKernelService) {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let grant = try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey(), categoryKey: KernelCrypto.randomKey())
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3), grant: grant)
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks())
        let opening = await model.unlock(code: "code-du-kernel-1")
        XCTAssertEqual(opening, .opened)
        return (model, service)
    }
}
