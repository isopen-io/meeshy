import XCTest
@testable import Meeshy
import MeeshySDK

/// #22450 — l'assistant de création du Kernel (N0 → N2c) : une décision par
/// écran, retour sans perte, aucune erreur de création comptée comme un échec,
/// et un code qui ne quitte jamais la mémoire.
final class KernelSetupFlowTests: XCTestCase {

    // MARK: - Les étapes

    func test_start_leavesTheWelcome_forTheCodeKind_alphanumericRecommendedByDefault() {
        var flow = KernelSetupFlow()

        flow.start()

        XCTAssertEqual(flow.step, .codeKind)
        XCTAssertEqual(flow.kind, .alphanumeric)
        XCTAssertEqual(flow.stepNumber, 1)
    }

    func test_welcomeAndReady_carryNoProgress_theFiveStepsDo() {
        XCTAssertNil(KernelSetupFlow().stepNumber)
        let numbers = Self.walkToCategories().compactMap(\.stepNumber)
        XCTAssertEqual(numbers, [1, 2, 3, 4, 5])
        XCTAssertEqual(KernelSetupFlow.totalSteps, 5)
    }

    func test_aCodeThatBreaksARule_isRefusedWhereItWasTyped() {
        var flow = Self.atCreateCode()
        flow.draft = "azertyui"

        XCTAssertFalse(flow.submitCode(personalWords: []))
        XCTAssertEqual(flow.step, .createCode)
    }

    func test_confirmingWithAnotherCode_staysOnConfirm_andCountsNoFailure() {
        var flow = Self.atConfirm(code: "soleil42mer")

        flow.confirm("soleil42mex")

        XCTAssertEqual(flow.step, .confirmCode)
        XCTAssertTrue(flow.mismatch)
    }

    func test_restartFromTheBeginning_forgetsTheFirstCode() {
        var flow = Self.atConfirm(code: "soleil42mer")

        flow.restart()

        XCTAssertEqual(flow.step, .createCode)
        XCTAssertEqual(flow.draft, "")
        XCTAssertNil(flow.code)
    }

    func test_consent_isRequiredBeforeTheCategories() {
        var flow = Self.atConfirm(code: "soleil42mer")
        flow.confirm("soleil42mer")
        XCTAssertEqual(flow.step, .consent)

        flow.acceptConsent()
        XCTAssertEqual(flow.step, .consent, "sans la case « personne ne peut récupérer mon code », on ne passe pas")

        flow.acceptedNoRecovery = true
        flow.acceptConsent()
        XCTAssertEqual(flow.step, .categories)
    }

    func test_skipCategories_createsWithEveryCategoryInherited() {
        var flow = Self.atCategories()
        flow.toggle(.video)

        flow.skipCategories()

        XCTAssertEqual(flow.step, .creating)
        XCTAssertTrue(flow.ownCode.isEmpty)
    }

    func test_anOwnCodeCategory_asksForItsCodeThenItsConfirmation_beforeCreating() {
        var flow = Self.atCategories()
        flow.toggle(.video)

        flow.finishCategories()
        XCTAssertEqual(flow.step, .categoryCode(.video))
        XCTAssertNil(flow.submitCategoryCode("482913", for: .video))
        XCTAssertEqual(flow.step, .categoryConfirm(.video))
        flow.confirmCategoryCode("482913", for: .video)

        XCTAssertEqual(flow.step, .creating)
        XCTAssertEqual(flow.categoryCodes, [.video: "482913"])
    }

    func test_aTrivialCategoryCode_isRefused() {
        var flow = Self.atCategories()
        flow.toggle(.document)
        flow.finishCategories()

        XCTAssertNotNil(flow.submitCategoryCode("123456", for: .document))
        XCTAssertEqual(flow.step, .categoryCode(.document))
    }

    func test_back_keepsEveryChoice() {
        var flow = Self.atCategories()
        flow.toggle(.audio)

        flow.back()
        XCTAssertEqual(flow.step, .consent)
        XCTAssertTrue(flow.acceptedNoRecovery)
        flow.back()
        XCTAssertEqual(flow.step, .createCode)
        XCTAssertEqual(flow.draft, "soleil42mer", "le code tapé revient dans le champ")
        flow.back()
        XCTAssertEqual(flow.step, .codeKind)
        XCTAssertEqual(flow.ownCode, [.audio])
    }

    func test_changingTheKind_emptiesTheTypedCode() {
        var flow = Self.atCreateCode()
        flow.draft = "soleil42"
        flow.back()

        flow.chooseKind(.digits)
        flow.continueFromKind()

        XCTAssertEqual(flow.step, .createCode)
        XCTAssertEqual(flow.draft, "")
    }

    func test_aFailedCreation_isInterrupted_andRetryCreatesAgain() {
        var flow = Self.atCategories()
        flow.skipCategories()

        flow.creationFailed()
        XCTAssertEqual(flow.step, .interrupted)
        XCTAssertEqual(flow.code, "soleil42mer", "reprise à l'étape : rien n'est à retaper")

        flow.retry()
        XCTAssertEqual(flow.step, .creating)
    }

    func test_created_forgetsEveryCode() {
        var flow = Self.atCategories()
        flow.toggle(.video)
        flow.finishCategories()
        _ = flow.submitCategoryCode("482913", for: .video)
        flow.confirmCategoryCode("482913", for: .video)

        flow.created()

        XCTAssertEqual(flow.step, .ready)
        XCTAssertNil(flow.code)
        XCTAssertTrue(flow.categoryCodes.isEmpty)
        XCTAssertEqual(flow.draft, "")
    }

    // MARK: - Les codes de dossier ne se perdent jamais en silence

    func test_created_withCodesNotApplied_keepsThem_andSaysSo_neverReady() {
        var flow = Self.withVideoCode()

        flow.created(remaining: [.video: "482913"], applied: 0)

        XCTAssertEqual(flow.step, .ownCodesPending)
        XCTAssertEqual(flow.categoryCodes, [.video: "482913"], "le code du dossier reste en mémoire jusqu'à être posé")
        XCTAssertNil(flow.code, "le code du Kernel, lui, s'efface")
        XCTAssertEqual(flow.appliedOwn, 0)
    }

    func test_pendingCodes_appliedLater_reachReady_withTheirRealCount() {
        var flow = Self.withVideoCode()
        flow.created(remaining: [.video: "482913"], applied: 0)

        flow.created(remaining: [:], applied: 1)

        XCTAssertEqual(flow.step, .ready)
        XCTAssertEqual(flow.appliedOwn, 1)
        XCTAssertTrue(flow.categoryCodes.isEmpty)
    }

    func test_pendingCodes_givenUp_reachReady_withoutClaimingAnOwnCode() {
        var flow = Self.withVideoCode()
        flow.created(remaining: [.video: "482913"], applied: 0)

        flow.abandonOwnCodes()

        XCTAssertEqual(flow.step, .ready)
        XCTAssertEqual(flow.appliedOwn, 0)
        XCTAssertTrue(flow.categoryCodes.isEmpty)
        XCTAssertFalse(flow.ownCode.contains(.video))
    }

    func test_pendingCodes_haveNoBackNorStepNumber() {
        var flow = Self.withVideoCode()
        flow.created(remaining: [.video: "482913"], applied: 0)

        XCTAssertFalse(flow.canGoBack)
        XCTAssertNil(flow.stepNumber)
    }

    // MARK: - Quitter la page

    func test_leavingThePage_beforeCreation_forgetsTheCodeAndStartsOver() {
        var flow = Self.atCategories()
        flow.toggle(.video)

        flow.pageLeft()

        XCTAssertEqual(flow, KernelSetupFlow(), "aucun code ne reste dans une page montée hors écran")
    }

    func test_leavingThePage_keepsACreationInFlight_andPendingFolderCodes() {
        var creating = Self.atCategories()
        creating.skipCategories()
        creating.pageLeft()
        XCTAssertEqual(creating.step, .creating)

        var pending = Self.withVideoCode()
        pending.created(remaining: [.video: "482913"], applied: 0)
        pending.pageLeft()
        XCTAssertEqual(pending.categoryCodes, [.video: "482913"])
    }

    // MARK: - L'hôte garde l'assistant à l'écran

    func test_theKeepSheet_keepsTheAssistantMounted_untilItsEnd() {
        let all: (KernelCategory) -> Bool = { _ in true }
        XCTAssertEqual(KernelKeepStage.resolve(isOpen: true, settingUp: true, pending: [.image], readable: all), .vault,
                       "créé depuis « Garder », le Kernel s'ouvre avant que les codes de dossier soient posés")
        XCTAssertEqual(KernelKeepStage.resolve(isOpen: true, settingUp: false, pending: [.image], readable: all), .keep)
        XCTAssertEqual(KernelKeepStage.resolve(isOpen: false, settingUp: false, pending: [.image], readable: all), .vault)
    }

    func test_theRoot_showsTheAssistant_forAKernelToCreate_andUntilItsEnd() {
        XCTAssertTrue(KernelRootView.showsSetup(phase: .intro, settingUp: false))
        XCTAssertTrue(KernelRootView.showsSetup(phase: .open, settingUp: true), "N2c se montre sur un Kernel déjà ouvert")
        XCTAssertFalse(KernelRootView.showsSetup(phase: .open, settingUp: false))
        XCTAssertFalse(KernelRootView.showsSetup(phase: .locked(KernelLockInfo(failures: 0, attemptsBeforeNextConsequence: 3,
                                                                                nextConsequenceIsDestroy: false, nextPause: 0,
                                                                                nextFailureDestroys: false)), settingUp: false))
    }

    // MARK: - Les règles cochées pendant la frappe

    func test_checklist_alphanumeric_needsEightCharactersLettersAndDigits() {
        XCTAssertFalse(KernelCodeChecklist.evaluate("soleil4", kind: .alphanumeric, personalWords: []).longEnough)
        XCTAssertFalse(KernelCodeChecklist.evaluate("soleilmer", kind: .alphanumeric, personalWords: []).mixesLettersAndDigits)
        XCTAssertTrue(KernelCodeChecklist.evaluate("soleil42mer", kind: .alphanumeric, personalWords: []).passes)
    }

    func test_checklist_refusesKeyboardAndNumberSequences() {
        XCTAssertFalse(KernelCodeChecklist.evaluate("azerty12", kind: .alphanumeric, personalWords: []).notASequence)
        XCTAssertFalse(KernelCodeChecklist.evaluate("654321", kind: .digits, personalWords: []).notASequence)
        XCTAssertFalse(KernelCodeChecklist.evaluate("777777", kind: .digits, personalWords: []).notASequence)
    }

    func test_checklist_refusesABirthDateAndTheUsersName() {
        XCTAssertFalse(KernelCodeChecklist.evaluate("14071990", kind: .digits, personalWords: []).notPersonal)
        XCTAssertFalse(KernelCodeChecklist.evaluate("Talkieun42", kind: .alphanumeric, personalWords: ["talkieun"]).notPersonal)
        XCTAssertTrue(KernelCodeChecklist.evaluate("soleil42mer", kind: .alphanumeric, personalWords: ["talkieun", "al"]).notPersonal,
                      "un mot de deux lettres ne refuse pas tout le clavier")
    }

    func test_checklist_digits_neverRequireLetters_andStayLessStrong() {
        let digits = KernelCodeChecklist.evaluate("482913", kind: .digits, personalWords: [])
        XCTAssertTrue(digits.passes)
        XCTAssertEqual(digits.strength, 2)
        XCTAssertEqual(KernelCodeChecklist.evaluate("soleil42mer", kind: .alphanumeric, personalWords: []).strength, 3)
        XCTAssertEqual(KernelCodeChecklist.evaluate("soleil42mer-vent", kind: .alphanumeric, personalWords: []).strength, 4)
    }

    // MARK: - L'adresse des alertes

    func test_alertAddress_isMasked() {
        XCTAssertEqual(KernelAlertAddress.masked("alice@exemple.com"), "a•••@exemple.com")
        XCTAssertNil(KernelAlertAddress.masked(nil))
        XCTAssertNil(KernelAlertAddress.masked("sans-arobase"))
    }

    // MARK: - Le code du Kernel n'est jamais un mot de passe du trousseau

    /// Tout le dossier `Features/Kernel`, pas une liste de fichiers : un champ de
    /// code ajouté ailleurs n'y échappe pas. Seul le mot de passe du COMPTE
    /// (destruction, R0) garde le rôle du trousseau, et il le dit par sa clé.
    func test_everyKernelCodeField_usesTheSecretRole_neverTheAccountPasswordOne() throws {
        let kernel = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Kernel")
        let files = try FileManager.default.contentsOfDirectory(at: kernel, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == "swift" }
        XCTAssertGreaterThan(files.count, 10, "le dossier du Kernel est lu en entier")
        var codeFields = 0
        for file in files {
            let source = try String(contentsOf: file, encoding: .utf8)
            XCTAssertFalse(source.contains("SecureField("),
                           "\(file.lastPathComponent) : un champ secret passe par MeeshyPasswordField, qui porte le rôle")
            for line in source.components(separatedBy: .newlines) where line.contains("MeeshyPasswordField(") {
                if line.contains("\"kernel.destroy.password\"") { continue }
                codeFields += 1
                XCTAssertTrue(line.contains("role: .secret"),
                              "\(file.lastPathComponent) : un toucher sur la suggestion du trousseau ferait du mot de passe du compte le code du Kernel — \(line)")
            }
        }
        XCTAssertGreaterThanOrEqual(codeFields, 3, "création, confirmation, ouverture")
    }

    // MARK: - Fabrique

    private static func atCreateCode() -> KernelSetupFlow {
        var flow = KernelSetupFlow()
        flow.start()
        flow.continueFromKind()
        return flow
    }

    private static func atConfirm(code: String) -> KernelSetupFlow {
        var flow = atCreateCode()
        flow.draft = code
        XCTAssertTrue(flow.submitCode(personalWords: []))
        return flow
    }

    private static func atCategories() -> KernelSetupFlow {
        var flow = atConfirm(code: "soleil42mer")
        flow.confirm("soleil42mer")
        flow.acceptedNoRecovery = true
        flow.acceptConsent()
        return flow
    }

    /// Une note sur une ligne ne peint pas sa seconde ligne : l'adresse des alertes n'y paraissait nulle part.
    func test_consent_alertAddress_isInANoteThatShowsItsDetail() throws {
        let screens = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Kernel/KernelSetupScreens.swift"))
        let notes = screens.components(separatedBy: "MeeshyNote(").dropFirst().map { $0.prefix(260) }
        let detailed = notes.filter { $0.prefix(while: { $0 != "}" }).contains("detail:") }
        XCTAssertFalse(detailed.isEmpty)
        for note in detailed { XCTAssertTrue(note.contains("form: .banner") || note.contains("form: .band"), String(note)) }
    }

    private static func withVideoCode() -> KernelSetupFlow {
        var flow = atCategories()
        flow.toggle(.video)
        flow.finishCategories()
        _ = flow.submitCategoryCode("482913", for: .video)
        flow.confirmCategoryCode("482913", for: .video)
        XCTAssertEqual(flow.step, .creating)
        return flow
    }

    private static func walkToCategories() -> [KernelSetupFlow] {
        var flow = KernelSetupFlow()
        var seen: [KernelSetupFlow] = []
        flow.start(); seen.append(flow)
        flow.continueFromKind(); seen.append(flow)
        flow.draft = "soleil42mer"
        _ = flow.submitCode(personalWords: []); seen.append(flow)
        flow.confirm("soleil42mer"); seen.append(flow)
        flow.acceptedNoRecovery = true
        flow.acceptConsent(); seen.append(flow)
        return seen
    }
}
