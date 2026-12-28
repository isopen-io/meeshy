import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #26665 — la base du serveur manque pendant la vérification d'un code : la personne ne voit qu'une ouverture un peu plus
/// longue, et si la panne dure, l'app dit que le serveur ne répond pas, jamais que le code est faux.
@MainActor
final class KernelServerSilentTests: XCTestCase {
    private static let trying = "POST /me/kernel/unlock/start", concluding = "POST /me/kernel/unlock/finish"
    private static let declaring = "POST /me/kernel/unlock/abort", reading = "GET /me/kernel", wrong = "mauvais-code"
    private static let silent = KernelVaultModel.UnlockOutcome.error(String(localized: "kernel.error.serverSilent"))

    func test_aBriefOutage_opensWithTheSameTry() async {
        let (phone, model) = await locked()
        lose(Self.concluding, times: 2, on: phone)

        let outcome = await model.unlock(code: KernelGatewayDouble.code)

        XCTAssertEqual(outcome, .opened)
        XCTAssertTrue(model.isOpen)
        XCTAssertEqual(count(Self.trying, on: phone), 1, "un seul essai, sa fin refaite")
        XCTAssertEqual(count(Self.concluding, on: phone), 3)
        XCTAssertEqual(phone.gateway.failures, 0)
    }

    /// L'essai du premier code attend toujours côté serveur : sa fin se refait, sinon la passerelle ferait patienter deux minutes.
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
        XCTAssertEqual(count(Self.trying, on: phone), 1, "le même essai, jamais un second")
        XCTAssertEqual(count(Self.concluding, on: phone), 4)
    }

    /// L'écran fermé puis rouvert, le Kernel est un autre objet : l'essai se retrouve quand même.
    func test_theScreenIsClosedDuringTheOutage_theNextOneOpensWithTheSameTry() async {
        let (phone, model) = await locked()
        lose(Self.concluding, times: 3, on: phone)
        _ = await model.unlock(code: KernelGatewayDouble.code)
        await model.leave().value

        let next = await phone.model().unlock(code: KernelGatewayDouble.code)

        XCTAssertEqual(next, .opened)
        XCTAssertEqual(count(Self.trying, on: phone), 1)
    }

    func test_anotherAccount_neverTakesTheWaitingTry() async {
        let (phone, model) = await locked()
        lose(Self.concluding, times: 3, on: phone)
        _ = await model.unlock(code: KernelGatewayDouble.code)
        phone.around.account = "un-autre-compte"

        _ = await phone.model().unlock(code: KernelGatewayDouble.code)

        XCTAssertEqual(count(Self.trying, on: phone), 2)
        XCTAssertEqual(count(Self.concluding, on: phone), 3)
    }

    /// Le bon code, sans réponse, puis un faux : il se compte sur l'essai qui attend, une seule fois.
    func test_aWrongCodeAfterTheOutage_countsOnce_onTheTryThatWaits() async {
        let (phone, model) = await locked()
        lose(Self.concluding, times: 3, on: phone)
        _ = await model.unlock(code: KernelGatewayDouble.code)

        let outcome = await model.unlock(code: Self.wrong)

        guard case .wrong(let info) = outcome else { return XCTFail("\(outcome)") }
        XCTAssertEqual(info.failures, 1)
        XCTAssertEqual(phone.gateway.failures, 1)
        XCTAssertEqual(count(Self.trying, on: phone), 1)
        let next = await model.unlock(code: KernelGatewayDouble.code)
        XCTAssertEqual(next, .opened)
    }

    /// Le faux code resté sans réponse se compte d'abord : l'état relu ensuite dit combien d'essais il reste vraiment.
    func test_aWrongCodeNeverAnswered_isCountedBeforeTheNextOneLeaves() async {
        let (phone, model) = await locked()
        lose(Self.declaring, times: 3, on: phone)
        let first = await model.unlock(code: Self.wrong)
        XCTAssertEqual(first, Self.silent)
        XCTAssertEqual(phone.gateway.failures, 0)
        phone.gateway.forgetTape()

        let next = await model.unlock(code: KernelGatewayDouble.code)

        XCTAssertEqual(next, .opened)
        XCTAssertEqual(Array(phone.gateway.tape.prefix(4)), [Self.declaring, Self.reading, Self.trying, Self.concluding])
        XCTAssertEqual(phone.gateway.attemptPositions.count, 2, "un essai compté, un essai réussi")
    }

    func test_aWrongCodeNeverAnswered_opensItsPause_andTheNextCodeDoesNotLeave() async {
        let (phone, model) = await locked()
        phone.gateway.countFailures(2)
        lose(Self.declaring, times: 3, on: phone)
        _ = await model.unlock(code: Self.wrong)
        phone.gateway.forgetTape()

        let next = await model.unlock(code: KernelGatewayDouble.code)

        guard case .paused = next else { return XCTFail("\(next)") }
        XCTAssertEqual(phone.gateway.failures, 3)
        XCTAssertEqual(count(Self.trying, on: phone), 0)
    }

    func test_theServerStillSilent_noOtherCodeLeaves() async {
        let (phone, model) = await locked()
        lose(Self.declaring, times: 6, on: phone)
        _ = await model.unlock(code: Self.wrong)
        phone.gateway.forgetTape()

        let next = await model.unlock(code: KernelGatewayDouble.code)

        XCTAssertEqual(next, Self.silent)
        XCTAssertEqual(count(Self.trying, on: phone), 0)
    }

    /// La place a été rendue pendant la panne : une ouverture entière se refait, sans que la personne retape son code.
    func test_theAttemptIsGoneAfterTheOutage_theWholeOpeningIsRedoneOnce() async {
        let (phone, model) = await locked()
        loseTheTry(on: phone)

        let outcome = await model.unlock(code: KernelGatewayDouble.code)

        XCTAssertEqual(outcome, .opened)
        XCTAssertEqual(count(Self.trying, on: phone), 2)
        XCTAssertEqual(phone.gateway.failures, 0)
    }

    func test_theAttemptIsGoneTwice_theServerIsSaidSilent_andTheCodeIsNotSaidWrong() async {
        let (phone, model) = await locked()
        loseTheTry(on: phone)
        loseTheTry(on: phone, after: 1)

        let outcome = await model.unlock(code: KernelGatewayDouble.code)

        XCTAssertEqual(outcome, Self.silent)
        XCTAssertEqual(count(Self.trying, on: phone), 2, "une seule ouverture refaite")
        XCTAssertEqual(phone.gateway.failures, 0)
    }

    /// Les deux minutes ont passé entre les deux codes : l'essai gardé ne vaut plus rien, un neuf part.
    func test_theWaitingTryIsGone_whenTheCodeIsTypedAgain_aNewOneOpens() async {
        let (phone, model) = await locked()
        lose(Self.concluding, times: 3, on: phone)
        _ = await model.unlock(code: KernelGatewayDouble.code)
        phone.gateway.dropTry()

        let next = await model.unlock(code: KernelGatewayDouble.code)

        XCTAssertEqual(next, .opened)
        XCTAssertEqual(count(Self.trying, on: phone), 2)
    }

    func test_anOutageBeforeTheTry_isNotNoticedEither() async {
        let (phone, model) = await locked()
        lose(Self.trying, times: 2, on: phone)

        let outcome = await model.unlock(code: KernelGatewayDouble.code)

        XCTAssertEqual(outcome, .opened)
        XCTAssertEqual(count(Self.trying, on: phone), 3)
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

        let outcome = await model.unlock(code: Self.wrong)

        guard case .wrong(let info) = outcome else { return XCTFail("\(outcome)") }
        XCTAssertEqual(info.failures, 1)
        XCTAssertEqual(phone.gateway.failures, 1)
        XCTAssertEqual(count(Self.declaring, on: phone), 2)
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

    /// La base manque APRÈS la preuve : la passerelle rend la place, et ne connaît plus l'essai à la demande suivante.
    private func loseTheTry(on phone: KernelPhone, after: Int = 0) {
        phone.gateway.refuse(Self.concluding, 503, "KERNEL_UNAVAILABLE", after: after, retryAfter: 0, dropsTry: true)
    }

    private func count(_ call: String, on phone: KernelPhone) -> Int { phone.gateway.tape.filter { $0 == call }.count }
}
