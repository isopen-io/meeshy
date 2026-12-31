import XCTest
@testable import Meeshy

/// #26891 — réinstaller l'app ne rend plus une session ouverte quand l'iPhone portait des codes de chats ; mettre à jour ne
/// déconnecte jamais.
@MainActor
final class ReinstalledSessionGateTests: XCTestCase {
    nonisolated deinit {}

    private let outsideXCTest = ["HOME": "/var/mobile"]

    private func makeDefaults() throws -> UserDefaults {
        let suite = "ReinstalledSessionGateTests.\(UUID().uuidString)"
        addTeardownBlock { UserDefaults.standard.removePersistentDomain(forName: suite) }
        return try XCTUnwrap(UserDefaults(suiteName: suite))
    }

    private func makePreferences(written: Bool) throws -> URL {
        let file = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).plist")
        if written { try Data("contenu illisible".utf8).write(to: file) }
        addTeardownBlock { try? FileManager.default.removeItem(at: file) }
        return file
    }

    /// Un lancement : ce que l'entrée du processus constate, puis la question tranchée. Rend si les sessions ont été fermées.
    private func launch(preferences: URL, defaults: UserDefaults, codes: Bool?) -> Bool {
        ReinstalledSessionGate.noteLaunch(preferences: preferences, defaults: defaults, environment: outsideXCTest)
        return settle(defaults: defaults, codes: codes)
    }

    private func settle(defaults: UserDefaults, codes: Bool?) -> Bool {
        var closed = false
        ReinstalledSessionGate(defaults: defaults, holdsCodes: { codes }, closeSessions: { closed = true }).settle()
        return closed
    }

    func test_freshInstall_onAPhoneThatHeldCodes_closesTheStoredSessions() throws {
        XCTAssertTrue(launch(preferences: try makePreferences(written: false), defaults: try makeDefaults(), codes: true))
    }

    func test_freshInstall_withoutAnyCode_keepsTheSession() throws {
        XCTAssertFalse(launch(preferences: try makePreferences(written: false), defaults: try makeDefaults(), codes: false))
    }

    /// Le fichier suffit : ni son contenu, ni une clé de cette version ne se lisent.
    func test_update_neverSignsOut_evenWhenThePreferencesCannotBeRead() throws {
        let preferences = try makePreferences(written: true)

        XCTAssertFalse(launch(preferences: preferences, defaults: try makeDefaults(), codes: true))
        XCTAssertFalse(launch(preferences: preferences, defaults: try makeDefaults(), codes: nil))
    }

    /// Une fois tranché, poser un code puis relancer l'app ne déconnecte personne.
    func test_theNextLaunches_neverCloseASessionOpenedSince() throws {
        let defaults = try makeDefaults()
        XCTAssertFalse(launch(preferences: try makePreferences(written: false), defaults: defaults, codes: false))

        XCTAssertFalse(launch(preferences: try makePreferences(written: true), defaults: defaults, codes: true))
    }

    /// Interrompu avant de trancher, le premier lancement a déjà écrit des préférences : la question reste posée.
    func test_aLaunchCutShort_isSettledByTheNextOne() throws {
        let defaults = try makeDefaults()
        ReinstalledSessionGate.noteLaunch(preferences: try makePreferences(written: false), defaults: defaults, environment: outsideXCTest)

        XCTAssertTrue(launch(preferences: try makePreferences(written: true), defaults: defaults, codes: true))
    }

    func test_codesThatCannotBeRead_reopenNothing_andAskAgain() throws {
        let defaults = try makeDefaults()
        XCTAssertTrue(launch(preferences: try makePreferences(written: false), defaults: defaults, codes: nil))
        XCTAssertTrue(settle(defaults: defaults, codes: true))
        XCTAssertFalse(settle(defaults: defaults, codes: true))
    }

    func test_aSessionOpenedWhileTheCodesCouldNotBeRead_isNeverClosedLater() throws {
        let defaults = try makeDefaults()
        XCTAssertTrue(launch(preferences: try makePreferences(written: false), defaults: defaults, codes: nil))

        ReinstalledSessionGate(defaults: defaults, holdsCodes: { nil }, closeSessions: {}).noteSessionOpened()

        XCTAssertFalse(settle(defaults: defaults, codes: true))
    }

    func test_underTheTestHarness_nothingIsNoted() throws {
        let defaults = try makeDefaults()
        ReinstalledSessionGate.noteLaunch(preferences: try makePreferences(written: false), defaults: defaults)

        XCTAssertFalse(defaults.bool(forKey: ReinstalledSessionGate.unsettledKey))
    }

    // MARK: - Ce qui compte comme un code

    func test_everyKindOfCode_counts() {
        for key in ["meeshy_master_pin", "meeshy_lock_c1", "meeshy_protected_chats_code"] {
            XCTAssertEqual(InMemoryConversationLockVault(items: [key: "x"]).holdsCodes(), true, key)
            XCTAssertEqual(InMemoryConversationLockVault(items: ["alice/\(key)": "x"]).holdsCodes(), true, "rangé sous un compte : \(key)")
        }
    }

    func test_whatOnlyAccompaniesACode_doesNot() {
        let vault = InMemoryConversationLockVault(items: [
            "meeshy_lock_biometric_state": "x", "meeshy_lock_c1.attempts": "x", "meeshy_kernel_conversations": "{}",
            "alice/meeshy_lock_biometric_state": "x", "alice/meeshy_lock_c1.attempts": "x", "alice/meeshy_kernel_conversations": "[]",
            "alice/meeshy_own_space": "1", "alice/meeshy_lock_c2": "",
        ])

        XCTAssertEqual(vault.holdsCodes(), false)
        XCTAssertEqual(InMemoryConversationLockVault().holdsCodes(), false)
    }

    func test_aSealedVault_doesNotAnswer() {
        let vault = InMemoryConversationLockVault(items: ["meeshy_master_pin": "x"])
        vault.sealed = true

        XCTAssertNil(vault.holdsCodes())
    }

    // MARK: - Sa place au lancement

    func test_theInstallationIsNoted_beforeAnythingWritesAPreference() throws {
        let entry = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/MeeshyLaunch.swift"))
        let noted = try XCTUnwrap(entry.range(of: "ReinstalledSessionGate.noteLaunch()"))
        let settled = try XCTUnwrap(entry.range(of: "ReinstalledSessionGate().settle()"), "un réveil en arrière-plan ne monte aucune fenêtre")
        XCTAssertLessThan(noted.lowerBound, settled.lowerBound)
        for writer in ["LaunchPrefetch.start()", "UILanguageOverride.applyIfNeeded()", "MeeshyApp.main()"] {
            XCTAssertLessThan(settled.lowerBound, try XCTUnwrap(entry.range(of: writer)).lowerBound, writer)
        }
    }

    func test_everyOpenedSession_answersTheQuestion() throws {
        let lifecycle = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/MeeshyApp+Lifecycle.swift"))
        XCTAssertTrue(lifecycle.contains("if isAuth {\n            ReinstalledSessionGate().noteSessionOpened()"))
    }

    func test_theQuestionIsAskedAgain_beforeTheFirstScreenReadsAnAccount() throws {
        let sequence = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/MeeshyApp+LaunchSequence.swift"))
        let settled = try XCTUnwrap(sequence.range(of: "ReinstalledSessionGate().settle()"))
        for reader in ["await wireNotificationToasts()", "await bootCaches()", "await resolveStoredSession()"] {
            XCTAssertLessThan(settled.lowerBound, try XCTUnwrap(sequence.range(of: reader)).lowerBound, reader)
        }
    }
}
