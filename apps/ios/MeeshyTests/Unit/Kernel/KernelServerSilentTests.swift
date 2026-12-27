import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #26665 — la base du serveur manque pendant la vérification d'un code : la personne ne voit qu'une ouverture un peu plus
/// longue, et si la panne dure, l'app dit que le serveur ne répond pas, jamais que le code est faux.
@MainActor
final class KernelServerSilentTests: XCTestCase {
    private static let trying = "POST /me/kernel/unlock/start", concluding = "POST /me/kernel/unlock/finish"
    private static let declaring = "POST /me/kernel/unlock/abort"
    private static let silent = KernelVaultModel.UnlockOutcome.error(String(localized: "kernel.error.serverSilent"))

    func test_aBriefOutage_opensWithTheSameTry() async {
        let (phone, model) = await locked()
        lose(Self.concluding, times: 2, on: phone)

        let outcome = await model.unlock(code: KernelGatewayDouble.code)

        XCTAssertEqual(outcome, .opened)
        XCTAssertTrue(model.isOpen)
        XCTAssertEqual(phone.gateway.tape.filter { $0 == Self.trying }.count, 1, "un seul essai, sa fin refaite")
        XCTAssertEqual(phone.gateway.tape.filter { $0 == Self.concluding }.count, 3)
        XCTAssertEqual(phone.gateway.failures, 0)
    }

    func test_anOutageThatLasts_saysTheServerIsSilent_andTheCodeStillOpensAfterwards() async {
        let (phone, model) = await locked()
        lose(Self.concluding, times: 3, on: phone)

        let outcome = await model.unlock(code: KernelGatewayDouble.code)

        XCTAssertEqual(outcome, Self.silent)
        XCTAssertEqual(phone.gateway.failures, 0)
        XCTAssertEqual(model.phase, .locked(model.lockInfo), "le pavé reste là")
        XCTAssertFalse(model.isWorking)

        let next = await model.unlock(code: KernelGatewayDouble.code)
        XCTAssertEqual(next, .opened)
    }

    func test_theAttemptIsGoneAfterTheOutage_theCodeIsNotSaidWrong() async {
        let (phone, model) = await locked()
        lose(Self.concluding, times: 1, on: phone)
        phone.gateway.refuse(Self.concluding, 409, "KERNEL_NO_ATTEMPT")

        let outcome = await model.unlock(code: KernelGatewayDouble.code)

        XCTAssertEqual(outcome, Self.silent)
        XCTAssertEqual(phone.gateway.failures, 0)
    }

    func test_aFolderCode_followsTheSameRule() async throws {
        let phone = KernelPhone(KernelGatewayDouble(ownCodes: [.video]))
        let model = try await phone.openKernel()
        lose(Self.concluding, times: 1, on: phone)

        let outcome = await model.unlock(code: KernelGatewayDouble.ownCode, category: .video)

        XCTAssertEqual(outcome, .opened)
        XCTAssertTrue(model.isReadable(.video))
    }

    func test_aWrongCode_isDeclaredAgain_andCountsOnce() async {
        let (phone, model) = await locked()
        lose(Self.declaring, times: 1, on: phone)

        let outcome = await model.unlock(code: "mauvais-code")

        guard case .wrong(let info) = outcome else { return XCTFail("\(outcome)") }
        XCTAssertEqual(info.failures, 1)
        XCTAssertEqual(phone.gateway.failures, 1)
        XCTAssertEqual(phone.gateway.tape.filter { $0 == Self.declaring }.count, 2)
    }

    // MARK: - Fabriques

    private func locked() async -> (phone: KernelPhone, model: KernelVaultModel) {
        let phone = KernelPhone(KernelGatewayDouble())
        let model = phone.model()
        await model.refresh()
        phone.gateway.forgetTape()
        return (phone, model)
    }

    private func lose(_ call: String, times: Int, on phone: KernelPhone) {
        phone.gateway.refuse(call, 503, "KERNEL_UNAVAILABLE", times: times, retryAfter: 0)
    }
}
