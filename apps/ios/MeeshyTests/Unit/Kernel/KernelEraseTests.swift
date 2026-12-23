import CryptoKit
import MeeshySDK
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
