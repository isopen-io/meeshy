import XCTest
@testable import Meeshy

/// Le code qui fait paraître les chats protégés (#26798) : libre, tapé deux fois, gardé dérivé au trousseau de cet appareil.
@MainActor
final class ProtectedChatsCodeTests: XCTestCase {

    private func makeSUT(vault: InMemoryConversationLockVault = InMemoryConversationLockVault(),
                         isProtectedDataAvailable: @escaping @MainActor () -> Bool = { true }) -> ConversationLockManager {
        ConversationLockManager(vault: vault, defaults: UserDefaults(suiteName: "protected-code-\(UUID().uuidString)")!,
                                biometrics: StubBiometricUnlocker(), iterations: 1_000,
                                isProtectedDataAvailable: isProtectedDataAvailable, notificationCenter: NotificationCenter())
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

    /// Le code PIN principal est la seule issue d'un code oublié : il ne part pas en le laissant derrière lui. La
    /// déconnexion n'en laisse rien au compte suivant.
    func test_theCode_leavesWithTheMasterPin_andWithTheSession() {
        let vault = InMemoryConversationLockVault()
        let sut = makeSUT(vault: vault)
        sut.setMasterPin("123456")
        sut.setProtectedCode("nuage")
        XCTAssertTrue(sut.removeMasterPin())
        XCTAssertFalse(sut.asksProtectedCode)

        sut.setProtectedCode("soleil")
        sut.resetForLogout()

        XCTAssertFalse(sut.asksProtectedCode)
        XCTAssertTrue(vault.items.isEmpty)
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

    // MARK: - Le code oublié

    /// Le retirer s'offre une fois le code PIN principal juste saisi, dans « Modifier », et seulement si un code existe.
    func test_removingAForgottenCode_isOfferedOnlyPastTheMasterPin() {
        XCTAssertTrue(ConversationLockSheet.offersSearchCodeRemoval(in: .changeMasterPin, step: 1, asksCode: true))

        XCTAssertFalse(ConversationLockSheet.offersSearchCodeRemoval(in: .changeMasterPin, step: 0, asksCode: true), "rien n'est encore prouvé")
        XCTAssertFalse(ConversationLockSheet.offersSearchCodeRemoval(in: .changeMasterPin, step: 2, asksCode: true))
        XCTAssertFalse(ConversationLockSheet.offersSearchCodeRemoval(in: .changeMasterPin, step: 1, asksCode: false))
        XCTAssertFalse(ConversationLockSheet.offersSearchCodeRemoval(in: .lockConversation, step: 1, asksCode: true))
        XCTAssertFalse(ConversationLockSheet.offersSearchCodeRemoval(in: .setupMasterPin, step: 1, asksCode: true))
    }

    /// Qui ouvre Réglages, Sécurité n'y lit pas qu'un code de recherche existe : l'écran est le même avec ou sans.
    func test_theSecurityScreen_neverSaysThatACodeExists() throws {
        for path in ["SecurityView.swift", "SecurityConversationLockSection.swift", "SecurityLockWords.swift"] {
            let code = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Settings/Views/" + path))
            for trace in ["asksProtectedCode", "ProtectedChats", "protectedCode", "SearchCode"] {
                XCTAssertFalse(code.contains(trace), "\(path) : \(trace)")
            }
        }
    }

    // MARK: - La feuille

    func test_theSheet_closesBySwipe_andKeepsItsCodeFromTheKeychainSuggestions() throws {
        let code = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ProtectedChatsCodeSheet.swift"))

        XCTAssertFalse(code.contains("xmark"))
        XCTAssertFalse(code.contains(".toolbar"))
        XCTAssertTrue(code.contains(".presentationDragIndicator(.visible)"))
        XCTAssertTrue(code.contains("role: .secret"))
        XCTAssertFalse(code.contains("role: .new"))
    }
}
