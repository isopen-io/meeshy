import Combine
import XCTest
@testable import Meeshy

/// Le code qui fait paraître les chats protégés (#26798) : libre, tapé deux fois, gardé dérivé au trousseau de cet appareil.
@MainActor
final class ProtectedChatsCodeTests: XCTestCase {

    private func makeSUT(vault: InMemoryConversationLockVault = InMemoryConversationLockVault(),
                         isProtectedDataAvailable: @escaping @MainActor () -> Bool = { true },
                         center: NotificationCenter = NotificationCenter()) -> ConversationLockManager {
        let defaults = UserDefaults(suiteName: "protected-code-\(UUID().uuidString)")!
        // La liste des verrous est lue, et vide : inconnue, elle interdit de retirer le code PIN principal.
        defaults.set([String](), forKey: ConversationLockDevice.lockedIdsKey("alice"))
        return ConversationLockManager(vault: vault, defaults: defaults,
                                       biometrics: StubBiometricUnlocker(), iterations: 1_000,
                                       isProtectedDataAvailable: isProtectedDataAvailable, notificationCenter: center,
                                       knownAccounts: { ["alice"] }, account: { "alice" })
    }

    // MARK: - Les deux saisies

    func test_draft_isReady_onlyWhenBothEntriesAreTheSameCode() {
        XCTAssertTrue(ProtectedChatsCodeDraft(first: "nuage bleu", second: "nuage bleu").isReady)
        XCTAssertTrue(ProtectedChatsCodeDraft(first: "4821", second: "4821").isReady)
        XCTAssertFalse(ProtectedChatsCodeDraft(first: "nuage bleu", second: "nuage").isReady)
        XCTAssertFalse(ProtectedChatsCodeDraft(first: "nuage bleu", second: "nuage gris").isReady)
        XCTAssertFalse(ProtectedChatsCodeDraft(first: "abc", second: "abc").isReady, "trop court, une recherche le taperait par hasard")
        XCTAssertFalse(ProtectedChatsCodeDraft().isReady)
    }

    /// L'écart se dit dès la première lettre fausse, jamais pendant que la seconde saisie avance juste.
    func test_draft_diverges_atTheFirstWrongLetter() {
        XCTAssertFalse(ProtectedChatsCodeDraft(first: "nuage", second: "").diverges)
        XCTAssertFalse(ProtectedChatsCodeDraft(first: "nuage", second: "nua").diverges)
        XCTAssertTrue(ProtectedChatsCodeDraft(first: "nuage", second: "nui").diverges)
        XCTAssertTrue(ProtectedChatsCodeDraft(first: "nuage", second: "nuages").diverges)
    }

    func test_rule_saysTheMinimumLength() {
        XCTAssertTrue(ProtectedChatsCodeCopy.rule.contains("\(ProtectedChatsCode.minimumLength)"))
    }

    // MARK: - Le trousseau

    func test_withoutACode_nothingIsAsked_andNoTextMatches() {
        let sut = makeSUT()

        XCTAssertFalse(sut.asksProtectedCode)
        XCTAssertFalse(sut.isProtectedCode(""))
        XCTAssertFalse(sut.isProtectedCode("nuage"))
    }

    func test_setProtectedCode_matchesItAndNothingElse() {
        let sut = makeSUT()

        XCTAssertTrue(sut.setProtectedCode("Nuage bleu"))

        XCTAssertTrue(sut.asksProtectedCode)
        XCTAssertTrue(sut.isProtectedCode("Nuage bleu"))
        XCTAssertTrue(sut.isProtectedCode(" nuage bleu "), "la majuscule et l'espace que le clavier ajoute ne font pas un autre code")
        XCTAssertFalse(sut.isProtectedCode("nuage"))
        XCTAssertFalse(sut.isProtectedCode("nuage bleu ciel"))
    }

    func test_setProtectedCode_tooShort_isRefused() {
        let sut = makeSUT()

        XCTAssertFalse(sut.setProtectedCode(" ab "))
        XCTAssertFalse(sut.asksProtectedCode)
    }

    func test_setProtectedCode_whenTheVaultRefuses_keepsThePreviousOne() {
        let vault = InMemoryConversationLockVault()
        let sut = makeSUT(vault: vault)
        sut.setProtectedCode("nuage")
        vault.refusesWrites = true

        XCTAssertFalse(sut.setProtectedCode("soleil"))
        XCTAssertTrue(sut.isProtectedCode("nuage"))
        XCTAssertFalse(sut.isProtectedCode("soleil"))
    }

    func test_theCode_survivesARelaunch_andIsNeverKeptInClear() {
        let vault = InMemoryConversationLockVault()
        makeSUT(vault: vault).setProtectedCode("nuage")

        XCTAssertTrue(makeSUT(vault: vault).isProtectedCode("nuage"))
        XCTAssertFalse(vault.items.values.contains { $0.contains("nuage") })
    }

    /// L'app réveillée trousseau scellé lit « rien » : ce n'est pas « aucun code », et les chats protégés restent cachés une
    /// fois le téléphone déverrouillé.
    func test_aSealedKeychain_isReadAgainOnceOpened() {
        let vault = InMemoryConversationLockVault()
        makeSUT(vault: vault).setProtectedCode("nuage")
        vault.sealed = true
        let relaunched = makeSUT(vault: vault, isProtectedDataAvailable: { !vault.sealed })
        XCTAssertFalse(relaunched.asksProtectedCode)

        vault.sealed = false

        XCTAssertTrue(relaunched.asksProtectedCode)
        XCTAssertTrue(relaunched.isProtectedCode("nuage"))
    }

    func test_removeProtectedCode_givesTheListBackToThePulls() {
        let vault = InMemoryConversationLockVault()
        let sut = makeSUT(vault: vault)
        sut.setProtectedCode("nuage")

        sut.removeProtectedCode()

        XCTAssertFalse(sut.asksProtectedCode)
        XCTAssertFalse(makeSUT(vault: vault).asksProtectedCode)
    }

    /// Le code PIN principal est la seule issue d'un code oublié : il ne part pas en le laissant derrière lui. Aucune
    /// déconnexion ne le retire (#26829).
    func test_theCode_leavesWithTheMasterPin_neverWithTheSession() {
        let vault = InMemoryConversationLockVault()
        let sut = makeSUT(vault: vault)
        sut.setMasterPin("123456")
        sut.setProtectedCode("nuage")
        XCTAssertTrue(sut.removeMasterPin())
        XCTAssertFalse(sut.asksProtectedCode)

        sut.setProtectedCode("soleil")
        sut.sessionDidExit()

        XCTAssertTrue(sut.isProtectedCode("soleil"))
        XCTAssertTrue(makeSUT(vault: vault).isProtectedCode("soleil"))
    }

    /// La liste laissée ouverte ne suffit pas : un code posé ne se change ni ne s'éteint sans le code PIN principal. Le poser
    /// la première fois n'en demande pas.
    func test_changingTheCode_takesTheMasterPin_onceOneIsSet() {
        let sut = makeSUT()
        sut.setMasterPin("123456")
        XCTAssertFalse(sut.guardsProtectedCode)

        sut.setProtectedCode("nuage")
        XCTAssertTrue(sut.guardsProtectedCode)

        sut.removeProtectedCode()
        XCTAssertFalse(sut.guardsProtectedCode)
    }

    func test_theGear_showsTheEditorOnlyPastTheMasterPin_andClosesWithTheApp() throws {
        let code = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ProtectedChatsCodeSheet.swift"))
        XCTAssertTrue(code.contains("State(initialValue: !lockManager.guardsProtectedCode)"))
        let gate = try XCTUnwrap(code.range(of: "if isAuthorized {"))
        XCTAssertTrue(code[gate.upperBound...].contains("mode: .openProtections"))
        XCTAssertTrue(code.contains("if phase == .background { dismiss() }"))
    }

    /// La feuille se présente seule, sans rien recevoir de l'écran qui l'ouvre : le pavé du code PIN principal quand un code
    /// existe, le réglage sinon.
    func test_theGear_opensOnItsOwn_withAndWithoutACode() {
        let sut = makeSUT()
        sut.setMasterPin("123456")
        let free = RenderedScreen(ProtectedChatsCodeSheet(lockManager: sut))
        XCTAssertTrue(free.says(ProtectedChatsCodeCopy.access))
        free.dismount()

        sut.setProtectedCode("nuage")
        let guarded = RenderedScreen(ProtectedChatsCodeSheet(lockManager: sut))
        defer { guarded.dismount() }
        XCTAssertTrue(guarded.labels.contains("5"), "le pavé")
        XCTAssertFalse(guarded.says(ProtectedChatsCodeCopy.access))
    }

    /// Posé depuis les Réglages, il doit atteindre la liste restée derrière.
    func test_setProtectedCode_isAnnounced() {
        let center = NotificationCenter(), sut = makeSUT(center: center)
        var announced = 0
        let watch = center.publisher(for: .conversationContentLocksDidChange).sink { _ in announced += 1 }
        defer { watch.cancel() }

        sut.setProtectedCode("nuage")

        XCTAssertEqual(announced, 1)
    }

    /// Le clavier n'apprend pas le code ; et il ne s'en tait pas SEULEMENT quand il y en a un, ce qui le dirait.
    func test_theSearchField_neverCorrects_whetherOrNotACodeExists() throws {
        let bar = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationListView+BottomBar.swift"))
        XCTAssertTrue(bar.contains(".autocorrectionDisabled()"))
        XCTAssertFalse(bar.contains("asksProtectedCode"))
    }

    /// Il cache l'entrée, il n'ouvre aucun chat : chacun garde son code, demandé hors du Kernel.
    func test_theCode_opensNoChat() {
        let sut = makeSUT(), chat = "0000000000000000000000f1"
        sut.setLock(conversationId: chat, pin: "1234")
        sut.setProtectedCode("nuage")

        XCTAssertTrue(sut.isProtectedCode("nuage"))
        XCTAssertFalse(sut.admitsOpening(chat))
        XCTAssertTrue(sut.isLocked(chat))
    }

    // MARK: - Réglages, Sécurité : derrière le code PIN principal

    /// Qui ouvre Réglages, Sécurité n'y lit ni qu'un code de recherche existe, ni combien de chats sont protégés, ni la
    /// biométrie : l'écran est le même avec ou sans.
    func test_theSecurityScreen_saysOnlyWhetherAMasterPinExists() throws {
        for path in ["SecurityView.swift", "SecurityConversationLockSection.swift"] {
            let code = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Settings/Views/" + path))
            for trace in ["asksProtectedCode", "ProtectedChats", "protectedCode", "protectedConversationIds", "locksText", "biometric", "Biometric"] {
                XCTAssertFalse(code.contains(trace), "\(path) : \(trace)")
            }
        }
    }

    /// Une seule porte : le code PIN principal juste. Quitter l'app la referme.
    func test_theProtections_openOnlyPastTheMasterPin_andCloseWithTheApp() throws {
        let code = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Settings/Views/ConversationProtectionSheet.swift"))
        XCTAssertTrue(code.contains("if let masterPin {"))
        XCTAssertTrue(code.contains("mode: .openProtections"))
        XCTAssertTrue(code.contains("if phase == .background { dismiss() }"))

        let pad = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ConversationLockSheet.swift"))
        let gate = try XCTUnwrap(pad.range(of: "case .openProtections:\n            if let message = masterPinRefusal() { return shakeAndReset(message) }"))
        XCTAssertTrue(pad[gate.upperBound...].prefix(120).contains("onMasterPin(pin)"))
    }

    /// Un code oublié se retire là, même quand plus aucun chat n'est protégé.
    func test_theAccessCode_staysReachable_asLongAsItIsSet() {
        XCTAssertTrue(ConversationProtectionSettings.offersChats(lockedCount: 0, asksCode: true))
        XCTAssertTrue(ConversationProtectionSettings.offersChats(lockedCount: 2, asksCode: false))
        XCTAssertFalse(ConversationProtectionSettings.offersChats(lockedCount: 0, asksCode: false), "rien à cacher : le réglage serait sans effet")
    }

    func test_theMasterPin_leavesOnlyOnceNoLockDependsOnIt() {
        XCTAssertEqual(ConversationProtectionSettings.masterPinRemoval(lockedCount: 0, isOffered: true), .offered)
        XCTAssertEqual(ConversationProtectionSettings.masterPinRemoval(lockedCount: 2, isOffered: false), .keptByLocks)
        XCTAssertEqual(ConversationProtectionSettings.masterPinRemoval(lockedCount: 0, isOffered: false), .unavailable,
                       "un chat rangé dans le Kernel, ou une liste pas encore lue, ne se dit pas")
    }

    // MARK: - La feuille

    /// Ses cartes prennent l'encre du thème : au ton par défaut du kit, leurs mots seraient blancs sur l'écran clair.
    func test_theRowsReadInLightMode() throws {
        for path in ["Main/Views/ProtectedChatsCodeSheet.swift", "Settings/Views/ConversationProtectionSheet.swift"] {
            XCTAssertTrue(try AppSourceGuard.unit("Meeshy/Features/" + path).contains(".meeshyGlassTone(.theme)"), path)
        }
    }

    func test_theSheet_closesBySwipe_andKeepsItsCodeFromTheKeychainSuggestions() throws {
        let code = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ProtectedChatsCodeSheet.swift"))

        XCTAssertFalse(code.contains("xmark"))
        XCTAssertFalse(code.contains(".toolbar"))
        XCTAssertTrue(code.contains(".presentationDragIndicator(.visible)"))
        XCTAssertTrue(code.contains("role: .secret"))
        XCTAssertFalse(code.contains("role: .new"))
    }
}
