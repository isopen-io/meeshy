import CryptoKit
import XCTest
@testable import Meeshy
import MeeshySDK

/// #22450 — l'assistant de création vit dans le MODÈLE, pas dans la vue : quand
/// on quitte la page (autre source, autre onglet, arrière-plan), la vue qui le
/// portait est démontée, et rien ne doit rester à moitié — ni une bienvenue de
/// création au-dessus d'un Kernel qui existe, ni des codes de dossier perdus en
/// silence, ni une création coupée par l'annulation de la tâche de la vue.
@MainActor
final class KernelSetupLifecycleTests: XCTestCase {

    // MARK: - Quitter la page

    func test_leave_withTheAssistantOnItsWelcome_bringsTheUnlockPadBack() async throws {
        let (model, _) = try Self.model()
        await model.refresh()
        model.setupInProgress = true

        await model.leave().value

        XCTAssertFalse(KernelRootView.showsSetup(phase: .locked(Self.info), settingUp: model.setupInProgress),
                       "un Kernel qui existe redemande son code, jamais la bienvenue de création")
    }

    func test_leave_midAssistant_forgetsEveryCode_andEndsTheSetup() async throws {
        let (model, _) = try Self.model()
        model.beginSetup()
        model.setupFlow.continueFromKind()
        model.setupFlow.draft = "soleil42mer"
        XCTAssertTrue(model.setupFlow.submitCode(personalWords: []))

        await model.leave().value

        XCTAssertEqual(model.setupFlow, KernelSetupFlow(), "aucun code ne survit à la page quittée")
        XCTAssertFalse(model.setupInProgress)
    }

    func test_leave_withFolderCodesPending_keepsThemInMemory_andTheAssistantMounted() async throws {
        let (model, _) = try Self.model()
        model.beginSetup()
        model.setupFlow.created(remaining: [.video: "482913"], applied: 0)

        await model.leave().value

        XCTAssertEqual(model.setupFlow.step, .ownCodesPending)
        XCTAssertEqual(model.setupFlow.categoryCodes, [.video: "482913"], "les codes de dossier ne se perdent pas en silence")
        XCTAssertTrue(model.setupInProgress)
    }

    func test_leave_onTheReadyScreen_endsTheSetup() async throws {
        let (model, _) = try Self.model()
        model.beginSetup()
        model.setupFlow.created()

        await model.leave().value

        XCTAssertFalse(model.setupInProgress, "« Ajouter mes premiers fichiers » n'aurait plus d'effet sur un Kernel refermé")
        XCTAssertEqual(model.setupFlow, KernelSetupFlow())
    }

    // MARK: - La création appartient au modèle

    func test_setupCreation_leftDuringTheFinalRequest_keepsThePendingFolderCodes() async throws {
        let (model, service) = try Self.model()
        model.setupFlow = Self.creatingWithVideoCode()
        model.setupInProgress = true
        await service.hold(.setupFinish)

        model.startSetupCreation()
        await service.untilWaiting(at: .setupFinish)
        model.leave()
        await service.release(.setupFinish)
        await model.setupCreation?.value

        XCTAssertEqual(model.setupFlow.step, .ownCodesPending)
        XCTAssertEqual(model.setupFlow.categoryCodes, [.video: "482913"])
        XCTAssertTrue(model.setupInProgress)
        XCTAssertFalse(model.isOpen)
    }

    func test_setupCreation_isStartedOnce_evenWhenAskedTwice() async throws {
        let (model, service) = try Self.model()
        model.setupFlow = Self.creatingWithoutFolderCodes()
        model.setupInProgress = true
        await service.hold(.setupFinish)

        model.startSetupCreation()
        model.startSetupCreation()
        await service.untilWaiting(at: .setupFinish)
        await service.release(.setupFinish)
        await model.setupCreation?.value

        let origins = await service.origins
        XCTAssertEqual(origins.count, 1, "une page remontée ne relance pas une création en vol")
        XCTAssertEqual(model.setupFlow.step, .ready)
        XCTAssertTrue(model.isOpen)
    }

    /// #22929 — la forme choisie dans l'assistant part avec la création.
    func test_setupCreation_saysTheKindChosenInTheAssistant() async throws {
        let (model, service) = try Self.model()
        model.setupFlow = Self.creatingWithoutFolderCodes()
        model.setupInProgress = true

        model.startSetupCreation()
        await model.setupCreation?.value

        let kinds = await service.codeKinds
        XCTAssertEqual(kinds, [model.setupFlow.kind])
    }

    // MARK: - Une réponse perdue APRÈS setupFinish n'est pas un refus

    func test_create_aGateway5xxAfterTheFinalRequest_isUnconfirmed() async throws {
        let (model, service) = try Self.model()
        await service.failSetupFinish(with: KernelServiceError.server(status: 502))

        let outcome = await model.create(code: "soleil42mer")

        XCTAssertEqual(outcome, .unconfirmed, "un 502/504 de Traefik peut suivre un setupFinish appliqué")
    }

    func test_create_aClientRefusal_staysAFailure() async throws {
        let (model, service) = try Self.model()
        await service.failSetupFinish(with: KernelServiceError.invalid(code: "VALIDATION"))

        let outcome = await model.create(code: "soleil42mer")

        XCTAssertEqual(outcome, .failed)
    }

    // MARK: - « Créé par moi » se prouve par l'écho, sinon on le dit

    func test_unconfirmedCreation_withoutItsEcho_saysTheKernelMayComeFromAnotherDevice() async throws {
        let (model, service) = try Self.model()
        await service.failSetupFinish(with: URLError(.networkConnectionLost))
        model.setupFlow = Self.creatingWithVideoCode()
        model.setupInProgress = true

        model.startSetupCreation()
        await model.setupCreation?.value

        XCTAssertEqual(model.setupFlow.step, .ownCodesPending)
        XCTAssertTrue(model.creationUnconfirmed)
        XCTAssertNotNil(KernelUnlockView.createdNotice(createdWhileLeaving: false, unconfirmed: model.creationUnconfirmed))
    }

    func test_unconfirmedCreation_whoseEchoArrives_isOurs() async throws {
        let (model, service) = try Self.model()
        await service.failSetupFinish(with: URLError(.networkConnectionLost))

        _ = await model.create(code: "soleil42mer")
        let sent = await service.origins
        let origin = try XCTUnwrap(sent.last ?? nil)
        _ = model.stateChanged(KernelStateEvent(reason: "created", epoch: 1, at: Date(), origin: origin))

        XCTAssertFalse(model.creationUnconfirmed, "l'écho de NOTRE origine prouve que la création était la nôtre")
    }

    func test_unconfirmedCreation_whoseEchoArrivedBeforeTheLostResponse_isOurs() async throws {
        let (model, service) = try Self.model()
        await service.hold(.setupFinish)
        await service.failSetupFinish(with: URLError(.networkConnectionLost))

        let creation = Task { await model.create(code: "soleil42mer") }
        await service.untilWaiting(at: .setupFinish)
        let sent = await service.origins
        let origin = try XCTUnwrap(sent.last ?? nil)
        _ = model.stateChanged(KernelStateEvent(reason: "created", epoch: 1, at: Date(), origin: origin))
        await service.release(.setupFinish)

        let outcome = await creation.value
        XCTAssertEqual(outcome, .unconfirmed)
        XCTAssertFalse(model.creationUnconfirmed, "le socket peut battre la réponse HTTP")
    }

    func test_unconfirmedNotice_neverClaimsTheKernelIsOurs() {
        let unconfirmed = KernelUnlockView.createdNotice(createdWhileLeaving: true, unconfirmed: true)
        XCTAssertNotEqual(unconfirmed, KernelUnlockView.createdNotice(createdWhileLeaving: true, unconfirmed: false))
        XCTAssertNil(KernelUnlockView.createdNotice(createdWhileLeaving: false, unconfirmed: false))
    }

    // MARK: - Fabrique

    private static let info = KernelLockInfo(failures: 0, attemptsBeforeNextConsequence: 3, nextConsequenceIsDestroy: false,
                                             nextPause: 0, nextFailureDestroys: false)

    private static func model() throws -> (KernelVaultModel, MockKernelService) {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let grant = try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey())
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3), grant: grant)
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks())
        return (model, service)
    }

    private static func atCategories() -> KernelSetupFlow {
        var flow = KernelSetupFlow()
        flow.start()
        flow.continueFromKind()
        flow.draft = "soleil42mer"
        _ = flow.submitCode(personalWords: [])
        flow.confirm("soleil42mer")
        flow.acceptedNoRecovery = true
        flow.acceptConsent()
        return flow
    }

    private static func creatingWithoutFolderCodes() -> KernelSetupFlow {
        var flow = atCategories()
        flow.skipCategories()
        return flow
    }

    private static func creatingWithVideoCode() -> KernelSetupFlow {
        var flow = atCategories()
        flow.toggle(.video)
        flow.finishCategories()
        _ = flow.submitCategoryCode("482913", for: .video)
        flow.confirmCategoryCode("482913", for: .video)
        return flow
    }
}
