import MeeshyUI
import SwiftUI
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #26547 — le dernier essai ne part qu'averti : l'état se relit avant l'envoi d'un code, du coffre comme d'un dossier, et la
/// réponse d'un essai suffit à dire une pause ou un effacement.
@MainActor
final class KernelLastTryTests: XCTestCase {
    private static let wrong = "mauvais-code"
    private static let reading = "GET /me/kernel", trying = "POST /me/kernel/unlock/start", concluding = "POST /me/kernel/unlock/finish"
    private static let generic = KernelVaultModel.UnlockOutcome.error(String(localized: "kernel.error.generic"))

    // MARK: - Rien ne part sur un état qu'on ne vient pas de lire

    func test_theStateCannotBeRead_theCodeStaysHere_andTheScreenSaysIt() async {
        let (phone, model) = await locked()
        phone.gateway.countFailures(9)
        phone.gateway.cut(Self.reading)

        let outcome = await model.unlock(code: Self.wrong)

        XCTAssertEqual(outcome, Self.generic)
        XCTAssertEqual(phone.gateway.tape, [Self.reading])
        XCTAssertFalse(phone.gateway.isErased)
        XCTAssertFalse(model.isWorking)
        XCTAssertEqual(model.door, .closed)
        XCTAssertNotNil(KernelUnlockView.warning(for: outcome))
    }

    func test_theStateIsBeingRead_theCodeWaitsForIt_thenTheWarningIsAskedFor() async throws {
        let bench = KernelDepositBench()
        let model = try bench.makeModel()
        await model.refresh()
        await bench.service.serveStatus(try Self.nineFailures())
        await bench.service.hold(.status)

        let attempt = Task { await model.unlock(code: Self.wrong) }
        await bench.service.untilWaiting(at: .status)
        await bench.settled()
        let early = await bench.service.finishes
        XCTAssertTrue(early.isEmpty, "l'état n'est pas lu, le code attend")
        await bench.service.release(.status)
        let outcome = await attempt.value

        XCTAssertEqual(outcome, .lastTry)
        XCTAssertTrue(model.lockInfo.nextFailureDestroys, "le pavé a de quoi avertir")
        let sent = await bench.service.finishes
        XCTAssertTrue(sent.isEmpty)
    }

    /// L'écran est resté là, rien ne l'a prévenu : l'accord d'abord, l'essai ensuite.
    func test_nineFailuresCountedElsewhere_theCodeWaitsForTheAgreement() async {
        let (phone, model) = await locked()
        phone.gateway.countFailures(9)

        let held = await model.unlock(code: Self.wrong)
        XCTAssertEqual(held, .lastTry)
        XCTAssertEqual(tries(on: phone), 0)
        XCTAssertEqual(model.phase, .locked(model.lockInfo))
        XCTAssertTrue(model.lockInfo.nextFailureDestroys)

        let agreed = await model.unlock(code: Self.wrong, lastTryAccepted: true)
        XCTAssertEqual(agreed, .destroyed)
        XCTAssertEqual(tries(on: phone), 1)
        XCTAssertTrue(phone.gateway.isErased)
    }

    /// Seul le code du Kernel se compte (#26902) : celui d'un dossier part sans accord, et ne change rien au compte.
    func test_aFolderCode_isNeverTheLastTry_andLeavesTheCountAlone() async throws {
        let phone = KernelPhone(KernelGatewayDouble(ownCodes: [.video]))
        let model = try await phone.openKernel()
        phone.gateway.forgetTape()
        phone.gateway.countFailures(9)

        let refused = await model.unlock(code: Self.wrong, category: .video)
        XCTAssertEqual(refused, .wrong(KernelLockInfo(failures: 0, attemptsBeforeNextConsequence: 3, nextConsequenceIsDestroy: false,
                                                      nextPause: KernelAttemptPolicy.attemptsBeforeNextConsequence(failures: 0).lockFor, nextFailureDestroys: false)))
        XCTAssertNil(KernelUnlockView.failure(after: refused).flatMap { KernelUnlockView.remaining($0) }, "aucun essai restant ne se dit")
        XCTAssertEqual(phone.gateway.failures, 9)
        XCTAssertFalse(phone.gateway.isErased)
        XCTAssertTrue(model.isOpen)

        let opened = await model.unlock(code: KernelGatewayDouble.ownCode, category: .video)
        XCTAssertEqual(opened, .opened)
        XCTAssertTrue(model.isReadable(.video))
        XCTAssertEqual(phone.gateway.failures, 9)
        XCTAssertTrue(model.lockInfo.nextFailureDestroys, "le compte du Kernel n'a pas bougé")
    }

    /// Une passerelle plus ancienne compte encore les codes de dossier : l'accord s'y demande toujours.
    func test_aFolderCode_onAnOlderGateway_stillAsksForTheAgreement() async throws {
        let phone = KernelPhone(KernelGatewayDouble(ownCodes: [.video], recovers: false))
        let model = try await phone.openKernel()
        phone.gateway.forgetTape()
        phone.gateway.countFailures(9)

        let held = await model.unlock(code: Self.wrong, category: .video)
        XCTAssertEqual(held, .lastTry)
        XCTAssertEqual(tries(on: phone), 0)
        XCTAssertTrue(model.isOpen)

        let agreed = await model.unlock(code: KernelGatewayDouble.ownCode, category: .video, lastTryAccepted: true)
        XCTAssertEqual(agreed, .opened)
        XCTAssertTrue(model.isReadable(.video))
        XCTAssertFalse(model.lockInfo.nextFailureDestroys, "ouvert, le compte repart de zéro")
    }

    func test_pausedOrErasedElsewhere_theScreenSaysIt_withoutLosingATry() async {
        let until = Date(timeIntervalSince1970: (Date().timeIntervalSince1970 + 3_600).rounded())
        let (paused, pausedModel) = await locked()
        paused.gateway.countFailures(3, lockedUntil: until)
        let pause = await pausedModel.unlock(code: Self.wrong)
        XCTAssertEqual(pause, .paused(until))
        XCTAssertEqual(pausedModel.phase, .pausedUntil(until, failures: 3))
        XCTAssertEqual(tries(on: paused), 0)
        XCTAssertEqual(paused.gateway.failures, 3)

        let (erased, erasedModel) = await locked()
        erased.gateway.countFailures(10)
        let erasure = await erasedModel.unlock(code: Self.wrong)
        XCTAssertEqual(erasure, .destroyed)
        XCTAssertEqual(erasedModel.phase, .destroyed(at: nil, cause: .failures))
        XCTAssertEqual(tries(on: erased), 0)
    }

    // MARK: - Le Kernel quitté, ou le compte changé, pendant la relecture

    func test_theAccountChangesWhileTheStateIsRead_nothingLeaves_andItsStateIsNotShown() async throws {
        let bench = KernelDepositBench()
        let model = try bench.makeModel()
        await model.refresh()
        let before = model.phase
        await bench.service.serveStatus(try Self.nineFailures())
        await bench.service.hold(.status)
        let attempt = Task { await model.unlock(code: "code-du-kernel-1") }
        await bench.service.untilWaiting(at: .status)

        bench.activeAccount = "compte-b"
        await bench.service.release(.status)
        let outcome = await attempt.value

        guard case .error = outcome else { return XCTFail("\(outcome)") }
        XCTAssertEqual(model.phase, before)
        let sent = await bench.service.finishes
        XCTAssertTrue(sent.isEmpty)
    }

    /// La feuille « Ajouter au Kernel » fermée, ou l'app quittée : rien n'était parti, aucun essai ne se compte.
    func test_theKernelIsLeftWhileTheStateIsRead_nothingLeaves_andTheSessionIsRevokedOnce() async throws {
        for category in [nil, KernelCategory.image] {
            let bench = KernelDepositBench()
            let model = category == nil ? try bench.makeModel() : try await bench.open()
            let known = await bench.service.finishes.count
            await bench.service.hold(.status)
            let attempt = Task { await model.unlock(code: "code-du-kernel-1", category: category) }
            await bench.service.untilWaiting(at: .status)

            await model.leave().value
            await bench.service.release(.status)
            let outcome = await attempt.value

            guard case .error = outcome else { return XCTFail("\(outcome)") }
            XCTAssertFalse(model.isOpen)
            let sent = await bench.service.finishes.count
            XCTAssertEqual(sent, known)
            let revoked = await bench.service.lockedSessions
            XCTAssertEqual(revoked, category == nil ? [] : ["session-1"])
        }
    }

    /// L'état est lu, le code va partir : quitté à cet instant, il ne part pas non plus.
    func test_theKernelIsLeftJustBeforeTheCodeLeaves_nothingLeaves() async throws {
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3))
        let tasks = LeavingAsTheCodeLeaves()
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(), backgroundTasks: tasks)
        tasks.model = model

        let outcome = await model.unlock(code: Self.wrong)

        guard case .error = outcome else { return XCTFail("\(outcome)") }
        XCTAssertTrue(tasks.hasLeft)
        let sent = await service.finishes
        XCTAssertTrue(sent.isEmpty)
    }

    /// Un autre appareil referme ce Kernel pendant la relecture : la session du dossier ne reste ouverte nulle part.
    func test_lockedElsewhereWhileTheStateIsRead_nothingLeaves_andTheSessionIsRevoked() async throws {
        let bench = KernelDepositBench()
        let model = try await bench.open()
        let known = await bench.service.finishes.count
        await bench.service.hold(.status)
        let attempt = Task { await model.unlock(code: "code-du-dossier-1", category: .image) }
        await bench.service.untilWaiting(at: .status)

        _ = model.stateChanged(KernelStateEvent(reason: "locked", epoch: 2, at: Date(), origin: "autre-appareil"))
        await bench.service.release(.status)
        let outcome = await attempt.value

        guard case .error = outcome else { return XCTFail("\(outcome)") }
        let sent = await bench.service.finishes.count
        XCTAssertEqual(sent, known)
        let revoked = await bench.service.lockedSessions
        XCTAssertEqual(revoked, ["session-1"])
    }

    // MARK: - Une seule relecture par ouverture

    func test_anOpening_readsTheStateOnce_beforeTheCode_andTheCountIsBackToZero() async {
        let (phone, model) = await locked()
        phone.gateway.countFailures(2)

        let outcome = await model.unlock(code: KernelGatewayDouble.code)

        XCTAssertEqual(outcome, .opened)
        XCTAssertTrue(model.isOpen)
        XCTAssertEqual(Array(phone.gateway.tape.prefix(3)), [Self.reading, Self.trying, Self.concluding])
        XCTAssertEqual(phone.gateway.tape.filter { $0 == Self.reading }.count, 1)
        XCTAssertEqual(model.lockInfo.failures, 0, "le code d'un dossier ne rappelle pas des essais effacés")
        XCTAssertNil(KernelUnlockView.remaining(model.lockInfo))
    }

    /// La relecture part pendant le calcul du code : elle n'attend pas qu'il finisse.
    func test_theStateIsRead_whileTheCodeIsComputed() async throws {
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3))
        let opaque = SlowCode()
        let model = KernelVaultModel(service: service, opaque: opaque, backgroundTasks: RecordingBackgroundTasks())
        await service.hold(.status)

        let attempt = Task { await model.unlock(code: Self.wrong) }
        var together = false
        for _ in 0..<400 where !together {
            let reads = await service.waiting(at: .status), computes = await opaque.isComputing
            together = reads == 1 && computes
            try await Task.sleep(for: .milliseconds(5))
        }

        XCTAssertTrue(together)
        await opaque.finish()
        await service.release(.status)
        _ = await attempt.value
    }

    // MARK: - La réponse de l'essai suffit

    func test_theNextReadingFails_thePauseIsSaidAnyway() async {
        let (phone, model) = await locked()
        phone.gateway.countFailures(2)
        loseTheNextReading(on: phone)

        let outcome = await model.unlock(code: Self.wrong)

        guard case .paused(let until) = outcome else { return XCTFail("\(outcome)") }
        XCTAssertEqual(model.phase, .pausedUntil(until, failures: 3))
    }

    func test_theNextReadingFails_theErasureIsSaidAnyway() async {
        let (phone, model) = await locked()
        phone.gateway.countFailures(9)
        loseTheNextReading(on: phone)

        let outcome = await model.unlock(code: Self.wrong, lastTryAccepted: true)

        XCTAssertEqual(outcome, .destroyed)
        guard case .destroyed(_, cause: .failures) = model.phase else { return XCTFail("\(model.phase)") }
    }

    /// Effacé pendant l'essai, d'un autre appareil : la passerelle le dit sans dire pourquoi, l'écran non plus.
    func test_erasedDuringTheAttempt_theErasureIsSaidAnyway_andBlamesNobody() async {
        let (phone, model) = await locked()
        phone.gateway.refuse("POST /me/kernel/unlock/abort", 410, "KERNEL_VAULT_DESTROYED")
        loseTheNextReading(on: phone)

        let outcome = await model.unlock(code: Self.wrong)

        XCTAssertEqual(outcome, .destroyed)
        XCTAssertEqual(model.phase, .destroyed(at: nil, cause: .unknown))
    }

    // MARK: - Ce que l'écran montre

    /// L'écran du Kernel comme la feuille « Ajouter au Kernel » : l'avertissement paraît sans que le code compte pour un refus,
    /// et le code retapé part.
    func test_theCodeIsHeld_theWarningAppears_thenTheCodeTypedAgainLeaves() async throws {
        for keeps in [false, true] {
            let (phone, model) = await locked()
            let felt = Felt()
            let content = keeps
                ? AnyView(KernelKeepSheet(batch: KernelKeepBatch(items: [.photo("plage.jpg")], owner: phone.around.account), model: model,
                                          accounts: KernelKeptVaultTests.noAccountChange, keeper: phone.keeper, onClose: {}))
                : AnyView(KernelRootView(model: model, onLeave: {}))
            let screen = RenderedScreen(content.environment(\.scenePhase, .active).environment(\.kernelCodeHaptic) { felt.intents.append($0) })
            defer { screen.dismount() }
            // L'écran lit l'état en paraissant ; les essais se comptent ailleurs juste après.
            await waitUntil("l'état lu en paraissant") { phone.gateway.tape.contains(Self.reading) }
            try await Task.sleep(for: .milliseconds(300))
            phone.gateway.countFailures(9)

            try await type("284917", on: screen)
            await waitUntil("l'avertissement, feuille d'ajout : \(keeps)") { screen.node(KernelFinalWarningView.identifier) != nil }
            XCTAssertEqual(tries(on: phone), 0)
            XCTAssertEqual(felt.intents, [], "un code retenu n'est pas un code refusé")

            XCTAssertTrue(screen.activate(labeled: String(localized: "kernel.final.continue")))
            try await type("284917", on: screen)
            await waitUntil("l'essai accepté, feuille d'ajout : \(keeps)") { phone.gateway.isErased }
            XCTAssertEqual(tries(on: phone), 1)
        }
    }

    /// L'état se relit pendant le calcul du code : l'avertissement attend que l'essai rende la main. Montré plus tôt, le pavé
    /// accepté ne répondait pas encore, puis l'avertissement revenait une seconde fois.
    func test_theCodeIsStillComputed_theWarningWaits_thenShowsOnlyOnce() async throws {
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3))
        let opaque = SlowCode()
        let model = KernelVaultModel(service: service, opaque: opaque, backgroundTasks: RecordingBackgroundTasks())
        await model.refresh()
        let screen = RenderedScreen(KernelRootView(model: model, onLeave: {}).environment(\.scenePhase, .active))
        defer { screen.dismount() }
        await waitUntil("l'état lu en paraissant") { model.statusReads >= 2 }
        await service.serveStatus(try Self.nineFailures())

        try await type("284917", on: screen)
        await waitUntil("l'état relu, neuf essais ratés") { model.lockInfo.nextFailureDestroys }
        try await Task.sleep(for: .milliseconds(200))
        let computes = await opaque.isComputing
        XCTAssertTrue(computes)
        XCTAssertNil(screen.node(KernelFinalWarningView.identifier), "l'essai n'a pas rendu la main")

        await opaque.finish()
        await waitUntil("l'avertissement") { screen.node(KernelFinalWarningView.identifier) != nil }
        XCTAssertTrue(screen.activate(labeled: String(localized: "kernel.final.continue")))
        try await type("2", on: screen)
        XCTAssertNil(screen.node(KernelFinalWarningView.identifier), "accepté, il ne se redemande pas")
    }

    /// L'accord vaut pour ce dernier essai-là : le Kernel ouvert ailleurs, puis les essais de nouveau épuisés, il se redemande.
    func test_theCountGoesBackToZero_thenToTheLastTry_theAgreementIsAskedAgain() async throws {
        let (phone, model) = await locked()
        phone.gateway.countFailures(9)
        await model.refresh()
        let line = try XCTUnwrap(KernelUnlockView.remaining(model.lockInfo))
        let screen = RenderedScreen(KernelRootView(model: model, onLeave: {}).environment(\.scenePhase, .active))
        defer { screen.dismount() }
        await waitUntil("l'avertissement") { screen.node(KernelFinalWarningView.identifier) != nil }
        XCTAssertTrue(screen.activate(labeled: String(localized: "kernel.final.continue")))
        await waitUntil("le pavé et ses essais restants") { screen.labels.contains { $0.contains(line) } }

        phone.gateway.countFailures(0)
        await model.refresh()
        await waitUntil("le compte à zéro") { !screen.labels.contains { $0.contains(line) } }
        phone.gateway.countFailures(9)
        await model.refresh()

        await waitUntil("l'avertissement, de nouveau") { screen.node(KernelFinalWarningView.identifier) != nil }
        XCTAssertEqual(tries(on: phone), 0)
    }

    // MARK: - Fabriques

    /// Un Kernel refermé, son pavé à l'écran, l'état lu AVANT que des codes faux ne se comptent ailleurs.
    private func locked() async -> (phone: KernelPhone, model: KernelVaultModel) {
        let phone = KernelPhone(KernelGatewayDouble())
        let model = phone.model()
        await model.refresh()
        phone.gateway.forgetTape()
        return (phone, model)
    }

    private func tries(on phone: KernelPhone) -> Int { phone.gateway.tape.filter { $0 == Self.trying }.count }

    /// L'état se relit avant l'envoi ; la relecture qui suit la réponse échoue.
    private func loseTheNextReading(on phone: KernelPhone) { phone.gateway.refuse(Self.reading, 502, "BAD_GATEWAY", after: 1) }

    private static func nineFailures() throws -> KernelStatus {
        try KernelVaultModelTests.status(failures: 9, before: 1, nextFailureDestroys: true)
    }

    private func type(_ code: String, on screen: RenderedScreen) async throws {
        for key in code {
            XCTAssertTrue(screen.activate(labeled: String(key)), "la touche \(key) ne répond pas : \(screen.labels)")
            try await Task.sleep(for: .milliseconds(60))
        }
    }

    private func waitUntil(_ what: String, _ condition: () -> Bool) async {
        for _ in 0..<250 where !condition() { try? await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(condition(), what)
    }

    @MainActor
    private final class Felt {
        nonisolated deinit {}
        var intents: [HapticSignature.Intent] = []
    }

    /// Le Kernel se quitte entre la dernière garde et la première requête de l'essai.
    @MainActor
    private final class LeavingAsTheCodeLeaves: BackgroundTaskScheduling {
        nonisolated deinit {}
        weak var model: KernelVaultModel?
        private(set) var hasLeft = false

        func beginTask(name: String, expirationHandler: (@Sendable () -> Void)?) -> UIBackgroundTaskIdentifier {
            guard name == "kernel.unlock" else { return UIBackgroundTaskIdentifier(rawValue: 1) }
            Task {
                model?.leave()
                hasLeft = true
            }
            return UIBackgroundTaskIdentifier(rawValue: 1)
        }
        func endTask(_ identifier: UIBackgroundTaskIdentifier) {}
    }

    /// Un calcul du code qui ne finit que lorsqu'on le dit.
    private actor SlowCode: KernelOpaqueClient {
        private(set) var isComputing = false
        private var isDone = false

        func finish() { isDone = true }

        func startLogin(code: String) async throws -> (state: String, request: String) {
            isComputing = true
            while !isDone { try await Task.sleep(for: .milliseconds(5)) }
            return (code, "q")
        }
        func finishLogin(code: String, state: String, response: String) async throws -> (finishRequest: String, exportKey: String)? { nil }
        func startRegistration(code: String) async throws -> (state: String, request: String) { (code, "q") }
        func finishRegistration(code: String, state: String, response: String) async throws -> (record: String, exportKey: String) { ("record", "") }
    }
}

extension MockKernelService {
    /// Le réseau tombe une fois le code parti : l'état, lu avant l'envoi, ne se relit plus après la réponse. `.unlockFinish` se
    /// retient avant l'essai.
    func loseTheStatusOnceTheCodeHasLeft() async {
        await untilWaiting(at: .unlockFinish)
        failStatusReads()
        release(.unlockFinish)
    }

    func outcomeWhenTheStatusIsLostAfterTheCode(_ unlock: @escaping @MainActor () async -> KernelUnlockOutcome) async -> KernelUnlockOutcome {
        hold(.unlockFinish)
        let attempt = Task { @MainActor in await unlock() }
        await loseTheStatusOnceTheCodeHasLeft()
        return await attempt.value
    }
}
