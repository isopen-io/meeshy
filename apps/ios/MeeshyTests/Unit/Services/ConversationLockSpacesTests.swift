import UIKit
import XCTest
@testable import Meeshy

/// **Chaque compte du téléphone a ses codes de chats, et n'en partage aucun** (#20764). Les témoins lisent le trousseau et
/// les fichiers, pas seulement la liste : c'est là que deux comptes se mélangeaient.
@MainActor
final class ConversationLockSpacesTests: XCTestCase {

    private let chat = "0000000000000000000000f1"
    private let other = "0000000000000000000000f2"

    /// Un téléphone : ce qui reste quand l'app se ferme, et le compte ouvert.
    @MainActor
    private final class Phone {
        nonisolated deinit {}

        let vault: InMemoryConversationLockVault
        let defaults: UserDefaults
        let container: URL
        let center = NotificationCenter()
        let biometrics = StubBiometricUnlocker()
        var known: Set<String> = ["alice", "bob"]
        var opened: String? = "alice"
        var isUnlocked = true
        var now = Date(timeIntervalSince1970: 1_800_000_000)

        init(vault: InMemoryConversationLockVault, defaults: UserDefaults, container: URL) {
            self.vault = vault
            self.defaults = defaults
            self.container = container
        }

        func launch() -> ConversationLockManager {
            ConversationLockManager(
                vault: vault, defaults: defaults, biometrics: biometrics, iterations: 1_000, now: { self.now },
                mirror: ConversationLockMirror(container: container, sharedDefaults: defaults),
                isProtectedDataAvailable: { self.isUnlocked }, hasKernel: { true }, notificationCenter: center,
                knownAccounts: { self.known }, account: { self.opened }
            )
        }

        func mirror(of account: String) -> NSELockMirrorRead {
            NSELockedConversationMirror.readFile(at: NSELockedConversationMirror.fileURL(inContainer: container, account: account))
        }

        func hasSharedCodes() -> Bool { vault.items.keys.contains { ConversationLockKey.account(of: $0) == nil } }
    }

    private func makePhone(_ items: [String: String] = [:]) throws -> Phone {
        let suite = "lock-spaces-\(UUID().uuidString)"
        let container = FileManager.default.temporaryDirectory.appendingPathComponent(suite, isDirectory: true)
        try FileManager.default.createDirectory(at: container, withIntermediateDirectories: true)
        addTeardownBlock {
            UserDefaults().removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: container)
        }
        return Phone(vault: InMemoryConversationLockVault(items: items), defaults: try XCTUnwrap(UserDefaults(suiteName: suite)),
                     container: container)
    }

    private func code(_ pin: String) throws -> String {
        try XCTUnwrap(ConversationPinCredential.derive(pin: pin, iterations: 1_000)).encoded
    }

    /// Le téléphone tel que la version d'avant l'a laissé : un seul jeu de codes pour tous.
    private func makePhoneFromBefore(kernel: String? = nil) throws -> Phone {
        var items = [
            "meeshy_master_pin": try code("111111"), "meeshy_lock_\(chat)": try code("1234"), "meeshy_lock_\(other)": try code("5678"),
            "meeshy_protected_chats_code": try XCTUnwrap(ProtectedChatsCode.credential(for: "les framboises")).encoded,
            "meeshy_lock_biometric_state": Data([1, 2, 3]).base64EncodedString(),
        ]
        items["meeshy_kernel_conversations"] = kernel
        let phone = try makePhone(items)
        phone.defaults.set([chat, other], forKey: SharedLockInheritance.sharedIdsKey)
        phone.defaults.set([chat, other], forKey: NSELockedConversationMirror.legacyDefaultsKey)
        NSELockedConversationMirror.mirror([chat, other], toFile: NSELockedConversationMirror.sharedFileURL(inContainer: phone.container))
        return phone
    }

    // MARK: - Rien ne se partage

    func test_whatAliceProtects_isUnknownToBob() throws {
        let phone = try makePhone(), sut = phone.launch()
        XCTAssertTrue(sut.setMasterPin("111111"))
        XCTAssertTrue(sut.setLock(conversationId: chat, pin: "1234"))
        XCTAssertTrue(sut.moveToKernel(chat))
        XCTAssertTrue(sut.setProtectedCode("les framboises"))
        XCTAssertEqual(sut.enableBiometricUnlock(authorizedBy: "111111"), .granted)

        phone.opened = "bob"

        XCTAssertFalse(sut.masterPinConfigured)
        XCTAssertFalse(sut.hasMasterPin())
        XCTAssertFalse(sut.verifyMasterPin("111111"))
        XCTAssertFalse(sut.isLocked(chat))
        XCTAssertFalse(sut.mayBeLocked(chat))
        XCTAssertTrue(sut.contentLockedConversationIds.isEmpty)
        XCTAssertFalse(sut.verifyLock(conversationId: chat, pin: "1234"))
        XCTAssertTrue(sut.kernelConversationIds.isEmpty)
        XCTAssertFalse(sut.mayBeInKernel(chat))
        XCTAssertFalse(sut.asksProtectedCode)
        XCTAssertFalse(sut.isProtectedCode("les framboises"))
        XCTAssertFalse(sut.biometricUnlockEnabled)
    }

    /// Le même groupe, protégé par les deux : deux codes, et chacun n'ouvre que chez soi.
    func test_theSameChat_hasACodePerAccount() throws {
        let phone = try makePhone(), sut = phone.launch()
        sut.setMasterPin("111111")
        sut.setLock(conversationId: chat, pin: "1234")
        phone.opened = "bob"
        sut.setMasterPin("222222")
        sut.setLock(conversationId: chat, pin: "9999")

        XCTAssertFalse(sut.verifyLock(conversationId: chat, pin: "1234"))
        XCTAssertTrue(sut.verifyLock(conversationId: chat, pin: "9999"))
        XCTAssertTrue(sut.verifyMasterPin("222222"))

        phone.opened = "alice"
        XCTAssertFalse(sut.verifyLock(conversationId: chat, pin: "9999"))
        XCTAssertTrue(sut.verifyLock(conversationId: chat, pin: "1234"))
        XCTAssertTrue(sut.verifyMasterPin("111111"))
    }

    /// Tout ce que Bob peut effacer, il l'efface chez lui : le coffre d'Alice ne bouge pas d'une ligne.
    func test_whateverBobErases_aliceKeepsEveryCode() throws {
        let phone = try makePhone(), sut = phone.launch()
        sut.setMasterPin("111111")
        sut.setLock(conversationId: chat, pin: "1234")
        sut.setProtectedCode("les framboises")
        let ofAlice = phone.vault.items.filter { ConversationLockKey.account(of: $0.key) == "alice" }

        phone.opened = "bob"
        sut.setMasterPin("222222")
        sut.setLock(conversationId: chat, pin: "9999")
        sut.removeLock(conversationId: chat)
        sut.removeAllLocks()
        sut.removeProtectedCode()
        sut.disableBiometricUnlock()
        sut.forceRemoveMasterPin()

        XCTAssertEqual(phone.vault.items.filter { ConversationLockKey.account(of: $0.key) == "alice" }, ofAlice)
        XCTAssertEqual(phone.mirror(of: "alice"), .ids([chat]))
        XCTAssertEqual(phone.mirror(of: "bob"), .ids([]))
        phone.opened = "alice"
        XCTAssertTrue(sut.isLocked(chat))
    }

    /// Se tromper chez Bob ne fait attendre personne chez Alice.
    func test_wrongTries_areCountedPerAccount() throws {
        let phone = try makePhone(), sut = phone.launch()
        sut.setLock(conversationId: chat, pin: "1234")
        phone.opened = "bob"
        sut.setLock(conversationId: chat, pin: "9999")
        for _ in 0..<10 { _ = sut.attemptLock(conversationId: chat, pin: "0000") }
        guard case .throttled = sut.attemptLock(conversationId: chat, pin: "9999") else { return XCTFail("Bob attend") }

        phone.opened = "alice"

        XCTAssertEqual(sut.attemptLock(conversationId: chat, pin: "1234"), .granted)
    }

    /// Un code donné chez Alice ne vaut pas une ouverture chez Bob, même dans la minute.
    func test_anOpeningGrantedToAlice_isNotWorthOneForBob() throws {
        let phone = try makePhone(), sut = phone.launch()
        sut.setLock(conversationId: chat, pin: "1234")
        phone.opened = "bob"
        sut.setLock(conversationId: chat, pin: "9999")
        phone.opened = "alice"
        XCTAssertEqual(sut.attemptLock(conversationId: chat, pin: "1234"), .granted)

        phone.opened = "bob"

        XCTAssertFalse(sut.admitsOpening(chat))
    }

    func test_eachAccountFindsItsCodesAgain_atTheNextLaunch() throws {
        let phone = try makePhone(), sut = phone.launch()
        sut.setLock(conversationId: chat, pin: "1234")
        phone.opened = "bob"
        sut.setLock(conversationId: other, pin: "9999")

        XCTAssertEqual(phone.launch().contentLockedConversationIds, [other])
        phone.opened = "alice"
        XCTAssertEqual(phone.launch().contentLockedConversationIds, [chat])
    }

    // MARK: - Une notification pour un autre compte

    /// L'app est ouverte chez Bob : une notification qui vise Alice se juge sur les codes d'Alice.
    func test_aPushForAnotherAccount_isJudgedOnItsOwnCodes() throws {
        let phone = try makePhone(), sut = phone.launch()
        sut.setLock(conversationId: chat, pin: "1234")
        phone.opened = "bob"
        sut.setLock(conversationId: other, pin: "9999")

        XCTAssertTrue(sut.mayBeLocked(chat, for: "alice"))
        XCTAssertFalse(sut.mayBeLocked(other, for: "alice"))
        XCTAssertFalse(sut.mayBeLocked(chat, for: "bob"))
        XCTAssertFalse(sut.mayBeLocked(chat, for: nil))
        XCTAssertTrue(sut.mayBeLocked(other, for: nil))
    }

    func test_theExtension_readsTheFileOfTheAccountThePushIsFor() throws {
        let phone = try makePhone(), sut = phone.launch()
        sut.setLock(conversationId: chat, pin: "1234")
        phone.opened = "bob"
        sut.setLock(conversationId: other, pin: "9999")

        XCTAssertEqual(phone.mirror(of: "alice"), .ids([chat]))
        XCTAssertEqual(phone.mirror(of: "bob"), .ids([other]))
    }

    // MARK: - Personne n'est connecté

    /// Entre deux comptes, tout chat protégé sur l'appareil le reste, et rien ne s'ouvre ni ne s'écrit.
    func test_whileNobodyIsConnected_everyProtectedChatStays_andNothingChanges() throws {
        let phone = try makePhone(), sut = phone.launch()
        sut.setLock(conversationId: chat, pin: "1234")
        phone.opened = "bob"
        sut.setLock(conversationId: other, pin: "9999")
        let before = phone.vault.items

        phone.opened = nil

        XCTAssertTrue(sut.isLocked(chat))
        XCTAssertTrue(sut.isLocked(other))
        XCTAssertFalse(sut.verifyLock(conversationId: chat, pin: "1234"))
        XCTAssertFalse(sut.setLock(conversationId: chat, pin: "0000"))
        XCTAssertFalse(sut.setMasterPin("333333"))
        sut.removeLock(conversationId: chat)
        sut.removeAllLocks()
        XCTAssertEqual(phone.vault.items, before)
        XCTAssertFalse(sut.admitsOpening(chat))
    }

    // MARK: - La mise à jour : chacun garde ce qu'il avait devant lui

    func test_theUpdate_givesEachAccountItsOwnCopyOfTheSharedCodes() throws {
        let phone = try makePhoneFromBefore(), sut = phone.launch()

        for account in ["alice", "bob"] {
            phone.opened = account
            XCTAssertEqual(sut.contentLockedConversationIds, [chat, other], account)
            XCTAssertTrue(sut.verifyMasterPin("111111"), account)
            XCTAssertTrue(sut.verifyLock(conversationId: chat, pin: "1234"), account)
            XCTAssertTrue(sut.verifyLock(conversationId: other, pin: "5678"), account)
            XCTAssertTrue(sut.isProtectedCode("les framboises"), account)
            XCTAssertTrue(sut.biometricUnlockEnabled, account)
            XCTAssertEqual(phone.mirror(of: account), .ids([chat, other]), account)
        }
    }

    /// Une fois tout le monde servi, plus aucun code commun : ni au trousseau, ni aux préférences, ni pour l'extension.
    func test_theUpdate_leavesNothingShared() throws {
        let phone = try makePhoneFromBefore()
        _ = phone.launch()

        XCTAssertFalse(phone.hasSharedCodes())
        XCTAssertNil(phone.defaults.object(forKey: SharedLockInheritance.sharedIdsKey))
        XCTAssertNil(phone.defaults.object(forKey: NSELockedConversationMirror.legacyDefaultsKey))
        XCTAssertEqual(
            NSELockedConversationMirror.readFile(at: NSELockedConversationMirror.sharedFileURL(inContainer: phone.container)), .absent
        )
    }

    func test_afterTheUpdate_aChangeStaysWithItsAccount() throws {
        let phone = try makePhoneFromBefore(), sut = phone.launch()
        sut.setMasterPin("333333")
        sut.removeLock(conversationId: chat)

        phone.opened = "bob"

        XCTAssertTrue(sut.verifyMasterPin("111111"))
        XCTAssertTrue(sut.verifyLock(conversationId: chat, pin: "1234"))
        phone.opened = "alice"
        XCTAssertFalse(phone.launch().isLocked(chat), "la mise à jour ne se rejoue pas")
    }

    /// Un chat rangé dans le Kernel va au compte qui l'a rangé ; chez l'autre, il reste un chat protégé.
    func test_theUpdate_givesTheKernelOnlyToWhoFilledIt() throws {
        let phone = try makePhoneFromBefore(kernel: "{\"\(chat)\":[\"alice\"]}"), sut = phone.launch()

        XCTAssertEqual(sut.kernelConversationIds, [chat])
        phone.opened = "bob"
        XCTAssertTrue(sut.kernelConversationIds.isEmpty)
        XCTAssertTrue(sut.isLocked(chat))
    }

    /// La liste d'avant les propriétaires : elle est au compte ouvert.
    func test_theUpdate_givesAKernelWithoutOwners_toTheOpenedAccount() throws {
        let phone = try makePhoneFromBefore(kernel: "[\"\(chat)\"]"), sut = phone.launch()

        XCTAssertEqual(sut.kernelConversationIds, [chat])
        phone.opened = "bob"
        XCTAssertTrue(sut.kernelConversationIds.isEmpty)
    }

    /// Un nouveau venu ne reçoit rien des autres.
    func test_anAccountAddedAfterTheUpdate_startsEmpty() throws {
        let phone = try makePhoneFromBefore(), sut = phone.launch()

        phone.known.insert("carol")
        phone.opened = "carol"

        XCTAssertFalse(sut.hasMasterPin())
        XCTAssertTrue(sut.contentLockedConversationIds.isEmpty)
        XCTAssertFalse(sut.mayBeLocked(chat))
    }

    // MARK: - Une mise à jour qui ne peut pas finir

    /// La liste des comptes n'est pas encore lue : rien ne s'efface, et le compte ouvert reste protégé.
    func test_whileTheAccountsAreUnknown_nothingIsHandedOver_andNoLockFalls() throws {
        let phone = try makePhoneFromBefore()
        for known in [Set<String>(), ["bob"]] {
            phone.known = known
            let before = phone.vault.items, sut = phone.launch()

            XCTAssertEqual(phone.vault.items, before)
            XCTAssertTrue(sut.isLocked(chat))
            XCTAssertTrue(sut.masterPinConfigured)
            XCTAssertTrue(sut.verifyLock(conversationId: chat, pin: "1234"))
        }
        phone.known = ["alice", "bob"]
        let sut = phone.launch()
        XCTAssertFalse(phone.hasSharedCodes())
        phone.opened = "bob"
        XCTAssertTrue(sut.isLocked(chat))
    }

    /// Le trousseau refuse d'écrire : les codes communs restent, et la passation se reprend au lancement suivant.
    func test_whenTheVaultRefusesTheCopies_theSharedCodesStay_andTheNextLaunchResumes() throws {
        let phone = try makePhoneFromBefore()
        phone.vault.refusesWrites = true

        let sut = phone.launch()
        XCTAssertTrue(phone.hasSharedCodes())
        XCTAssertTrue(sut.isLocked(chat))
        XCTAssertTrue(sut.verifyLock(conversationId: chat, pin: "1234"))

        phone.vault.refusesWrites = false
        let resumed = phone.launch()
        XCTAssertFalse(phone.hasSharedCodes())
        XCTAssertTrue(resumed.verifyLock(conversationId: chat, pin: "1234"))
    }

    /// Ce qu'Alice lève en attendant la passation ne lui revient pas ; Bob, lui, le reçoit.
    func test_whatAliceErasesWhileItWaits_doesNotComeBackToHer() throws {
        let phone = try makePhoneFromBefore()
        phone.known = []
        let waiting = phone.launch()
        waiting.removeLock(conversationId: chat)
        XCTAssertFalse(waiting.isLocked(chat))
        XCTAssertFalse(phone.launch().isLocked(chat))

        phone.known = ["alice", "bob"]
        let sut = phone.launch()

        XCTAssertFalse(sut.isLocked(chat))
        XCTAssertNil(phone.vault.items["alice/meeshy_lock_\(chat)"], "aucune trace vide ne reste")
        phone.opened = "bob"
        XCTAssertTrue(sut.verifyLock(conversationId: chat, pin: "1234"))
    }

    /// Le code changé en attendant est celui qui compte.
    func test_theCodeChangedWhileItWaits_isNotOverwritten() throws {
        let phone = try makePhoneFromBefore()
        phone.known = []
        phone.launch().setLock(conversationId: chat, pin: "4321")
        phone.known = ["alice", "bob"]
        let sut = phone.launch()

        XCTAssertTrue(sut.verifyLock(conversationId: chat, pin: "4321"))
        phone.opened = "bob"
        XCTAssertTrue(sut.verifyLock(conversationId: chat, pin: "1234"))
    }

    /// Réveillée avant le premier déverrouillage, l'app ne conclut rien ; déverrouillé, le téléphone finit la passation.
    func test_beforeTheFirstUnlock_nothingMoves_thenTheUnlockFinishesIt() throws {
        let phone = try makePhoneFromBefore()
        phone.isUnlocked = false
        phone.vault.sealed = true
        let before = phone.vault.items, sut = phone.launch()
        XCTAssertEqual(phone.vault.items, before)
        XCTAssertTrue(sut.mayBeLocked(chat))

        phone.isUnlocked = true
        phone.vault.sealed = false
        phone.center.post(name: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil)
        let drained = expectation(description: "file principale vidée")
        DispatchQueue.main.async { drained.fulfill() }
        wait(for: [drained], timeout: 2)

        XCTAssertFalse(phone.hasSharedCodes())
        XCTAssertEqual(sut.contentLockedConversationIds, [chat, other])
        XCTAssertTrue(sut.verifyMasterPin("111111"))
    }

    /// La liste des préférences perdue, les codes du trousseau disent encore ce qui était protégé.
    func test_theUpdate_withoutItsList_rebuildsItFromTheCodes() throws {
        let phone = try makePhone(["meeshy_lock_\(chat)": try code("1234"), "meeshy_lock_\(chat).attempts": "{}"])
        let sut = phone.launch()

        XCTAssertEqual(sut.contentLockedConversationIds, [chat])
        phone.opened = "bob"
        XCTAssertEqual(sut.contentLockedConversationIds, [chat])
    }
}
