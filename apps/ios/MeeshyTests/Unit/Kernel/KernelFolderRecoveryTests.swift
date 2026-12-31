import CryptoKit
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #26902 — un code de dossier oublié se remplace, ou s'enlève, avec le code du Kernel.
@MainActor
final class KernelFolderRecoveryTests: XCTestCase {
    private static let wrong = "mauvais-code"
    private static let keeping = "POST /me/kernel/folders/recovery"

    private func closedFolder(recovers: Bool = true) async throws -> (phone: KernelPhone, model: KernelVaultModel) {
        let phone = KernelPhone(KernelGatewayDouble(ownCodes: [.video], recovers: recovers))
        let model = try await phone.openKernel()
        phone.gateway.forgetTape()
        return (phone, model)
    }

    private func proven(_ folder: KernelFolderDoor = .media(.video), in model: KernelVaultModel) async -> KernelFolderRecovery {
        let recovery = KernelFolderRecovery(folder: folder, model: model)
        let outcome = await model.unlock(code: KernelGatewayDouble.code, recovery: recovery)
        XCTAssertEqual(outcome, .opened)
        XCTAssertTrue(recovery.isProven)
        return recovery
    }

    func test_theKernelCode_thenANewCode_opensTheFolder_andReplacesTheOldCode() async throws {
        let (phone, model) = try await closedFolder()
        let recovery = await proven(in: model)
        XCTAssertFalse(model.isReadable(.video), "rien ne s'ouvre avant le choix")

        let isSet = await recovery.setCode(KernelGatewayDouble.nextOwnCode)

        XCTAssertTrue(isSet, model.lastError ?? "")
        XCTAssertTrue(model.isReadable(.video))
        XCTAssertEqual(model.mode(of: .video), .ownCode)
        await model.leave().value
        let again = try await phone.openKernel()
        let opened = await again.unlock(code: KernelGatewayDouble.nextOwnCode, category: .video)
        XCTAssertEqual(opened, .opened)
        XCTAssertTrue(again.isReadable(.video))
    }

    func test_theNewCode_sendsItsOwnCopy_ofTheSameKey() async throws {
        let (phone, model) = try await closedFolder()
        let before = phone.gateway.copy(of: "VIDEO")
        let recovery = await proven(in: model)
        _ = await recovery.setCode(KernelGatewayDouble.nextOwnCode)

        let after = try XCTUnwrap(phone.gateway.copy(of: "VIDEO"))
        XCTAssertNotEqual(after, before)
        let key = try KernelCrypto.openRecoveryKey(after, masterKey: phone.gateway.masterKey, folder: "VIDEO", epoch: phone.gateway.epoch)
        XCTAssertEqual(key, phone.gateway.key(of: "VIDEO"))
    }

    func test_theKernelCode_canTakeTheFolderBack() async throws {
        let (phone, model) = try await closedFolder()
        let recovery = await proven(in: model)

        let refusal = await recovery.removeCode()

        XCTAssertNil(refusal)
        XCTAssertEqual(model.mode(of: .video), .inherited)
        XCTAssertTrue(model.isReadable(.video))
        XCTAssertNil(phone.gateway.copy(of: "VIDEO"))
    }

    func test_aKindKeptApart_comesBackToTheKernelCode() async throws {
        let gateway = KernelGatewayDouble()
        gateway.serveSeparateFolders()
        let phone = KernelPhone(gateway)
        let first = try await phone.openKernel()
        let isSet = await first.apart.setCode(KernelGatewayDouble.ownCode, for: .messages)
        XCTAssertTrue(isSet, first.lastError ?? "")
        await first.leave().value

        let model = try await phone.openKernel()
        let recovery = await proven(.kept(.messages), in: model)
        XCTAssertNil(model.apart.shelf(of: .messages))
        let refusal = await recovery.removeCode()

        XCTAssertNil(refusal)
        XCTAssertEqual(model.status?.hasOwnCode(.messages), false)
    }

    /// Ici, un code faux est un vrai essai sur le Kernel.
    func test_aWrongKernelCode_counts() async throws {
        let (phone, model) = try await closedFolder()
        let recovery = KernelFolderRecovery(folder: .media(.video), model: model)

        let outcome = await model.unlock(code: Self.wrong, recovery: recovery)

        guard case .wrong(let info) = outcome else { return XCTFail("\(outcome)") }
        XCTAssertEqual(info.failures, 1)
        XCTAssertEqual(phone.gateway.failures, 1)
        XCTAssertFalse(recovery.isProven)
        XCTAssertTrue(model.isOpen)
    }

    func test_theLastTry_asksForTheAgreement_hereToo() async throws {
        let (phone, model) = try await closedFolder()
        phone.gateway.countFailures(9)
        let outcome = await model.unlock(code: Self.wrong, recovery: KernelFolderRecovery(folder: .media(.video), model: model))
        XCTAssertEqual(outcome, .lastTry)
        XCTAssertEqual(phone.gateway.failures, 9)
    }

    func test_withoutACopy_orWithADamagedOne_theFolderAsksForItsOwnCodeFirst() async throws {
        let (phone, model) = try await closedFolder()
        for copy in [nil, String(repeating: "A", count: 80)] as [String?] {
            phone.gateway.setCopy(copy, of: "VIDEO")
            let recovery = KernelFolderRecovery(folder: .media(.video), model: model)
            let outcome = await model.unlock(code: KernelGatewayDouble.code, recovery: recovery)
            XCTAssertEqual(outcome, .error(KernelErrorWords.message(for: KernelFolderNotRecoverable())))
            XCTAssertFalse(recovery.isProven)
            XCTAssertFalse(model.isReadable(.video))
        }
        await model.refresh()
        XCTAssertEqual(model.status?.recoverable("VIDEO"), true)
    }

    func test_openingAnOlderFolderWithItsCode_leavesACopy() async throws {
        let (phone, model) = try await closedFolder()
        phone.gateway.setCopy(nil, of: "VIDEO")
        await model.refresh()
        XCTAssertEqual(model.status?.recoverable("VIDEO"), false)

        let opened = await model.unlock(code: KernelGatewayDouble.ownCode, category: .video)
        XCTAssertEqual(opened, .opened)
        let served = Date().addingTimeInterval(3)
        while model.status?.recoverable("VIDEO") != true, Date() < served { try await Task.sleep(for: .milliseconds(20)) }

        XCTAssertEqual(model.status?.recoverable("VIDEO"), true)
        XCTAssertEqual(phone.gateway.tape.filter { $0 == Self.keeping }.count, 1)
        let copy = try XCTUnwrap(phone.gateway.copy(of: "VIDEO"))
        XCTAssertEqual(try KernelCrypto.openRecoveryKey(copy, masterKey: phone.gateway.masterKey, folder: "VIDEO", epoch: phone.gateway.epoch),
                       phone.gateway.key(of: "VIDEO"))
    }

    func test_leavingTheKernel_erasesTheKeyBeforeAnyChoice() async throws {
        let (_, model) = try await closedFolder()
        let recovery = await proven(in: model)
        await model.leave().value
        XCTAssertFalse(recovery.isProven)
        let isSet = await recovery.setCode(KernelGatewayDouble.nextOwnCode)
        XCTAssertFalse(isSet)
    }

    func test_anOlderGateway_offersNothing_andCountsAsBefore() async throws {
        let (phone, model) = try await closedFolder(recovers: false)
        XCTAssertNil(model.status?.recoverable("VIDEO"))
        XCTAssertEqual(model.status?.countsCode(of: "VIDEO"), true)
        _ = await model.unlock(code: KernelGatewayDouble.ownCode, category: .video)
        XCTAssertFalse(phone.gateway.tape.contains(Self.keeping))
    }
}
