import CryptoKit
import Foundation
import Testing
@testable import MeeshySDK

/// Ce que l'appareil garde entre deux ouvertures, et ce qui l'efface (conception § 3).
struct KernelDepositPinTests {

    private struct Refused: Error {}

    private final class Keychain: KeychainStoring, @unchecked Sendable {
        private let lock = NSLock()
        private var values: [String: String] = [:]
        private var isRefusing = false
        private var isUnreadable = false
        /// Il rend encore ce qu'il tient, et n'écrit plus.
        var refusesWrites: Bool {
            get { lock.withLock { isRefusing } }
            set { lock.withLock { isRefusing = newValue } }
        }
        /// Il tient toujours ses valeurs, et ne les rend plus : comme un trousseau vide, vu d'ici.
        var refusesReads: Bool {
            get { lock.withLock { isUnreadable } }
            set { lock.withLock { isUnreadable = newValue } }
        }
        private func name(_ key: String, _ account: String?) -> String { "\(account ?? "")|\(key)" }
        func save(_ value: String, forKey key: String, account: String?) throws {
            try lock.withLock {
                guard !isRefusing else { throw Refused() }
                values[name(key, account)] = value
            }
        }
        func load(forKey key: String, account: String?) -> String? { lock.withLock { isUnreadable ? nil : values[name(key, account)] } }
        func delete(forKey key: String, account: String?) { lock.withLock { values[name(key, account)] = nil } }
        func saveAsync(_ value: String, forKey key: String, account: String?) async throws { try save(value, forKey: key, account: account) }
        func loadAsync(forKey key: String, account: String?) async -> String? { load(forKey: key, account: account) }
    }

    private func key(_ folder: String, epoch: Int = 1) throws -> KernelDepositKey {
        try KernelDepositKey.generated(for: folder, in: KernelDepositStage.vault(epoch: epoch), folderKey: KernelCrypto.randomKey(),
                                       box: KernelDepositStage.box).key
    }

    private func status(_ state: String = "ACTIVE", epoch: Int = 1, deposit: String = "") throws -> KernelStatus {
        try KernelDepositStage.decoded(KernelStatus.self, """
        {"state":"\(state)","vaultId":"\(KernelDepositStage.vaultId)","epoch":\(epoch),"ready":true,"consecutiveFailures":0,
         "attemptsBeforeNextConsequence":3,"nextConsequence":"pause","nextPauseMs":3600000,"nextFailureDestroys":false,
         "supportedFolders":["KEPT"],"folders":[],"categories":[]\(deposit)}
        """)
    }

    private func pinned() throws -> KernelDepositPin {
        var pin = KernelDepositPin()
        pin.pin(try key("IMAGE"))
        pin.setting = KernelDepositPin.Setting(seal: "s", requiresCode: false, version: 2)
        return pin
    }

    @Test func theSameVaultReadAgain_keepsThePin() throws {
        var pin = try pinned()
        let before = pin
        pin.read(try status())
        #expect(pin == before)
    }

    @Test func aVaultDestroyedOrRecreated_erasesItsKeys_andKeepsTheSetting() throws {
        for gone in [try status("DESTROYED"), try status(epoch: 2)] {
            var pin = try pinned()
            pin.read(gone)
            #expect(pin.keys.isEmpty)
            #expect(pin.vaultId == nil)
            #expect(pin.setting?.version == 2)
        }
    }

    @Test func aKeyOfAnotherVault_replacesEveryOldOne() throws {
        var pin = try pinned()
        pin.pin(try key("VIDEO", epoch: 2))
        #expect(Set(pin.keys.keys) == ["VIDEO"])
        #expect(pin.epoch == 2)
    }

    @Test func aStatusThatRequiresTheCode_hardensAtOnce_andNeverRelaxes() throws {
        let deposit = { (requires: Bool) in #","deposit":{"available":true,"requiresCode":\#(requires),"settingVersion":3,"unconverted":0,"folders":[]}"# }
        var pin = try pinned()
        pin.read(try status(deposit: deposit(true)))
        #expect(pin.setting == KernelDepositPin.Setting(seal: "s", requiresCode: true, version: 2))
        pin.read(try status(deposit: deposit(false)))
        #expect(pin.setting?.requiresCode == true)
    }

    @Test func theKeychain_keepsOnePinPerAccount() throws {
        let store = KernelDepositPinKeychain(keychain: Keychain())
        let pin = try pinned()
        try store.save(pin, for: "compte-a")
        #expect(store.pin(for: "compte-a") == pin)
        #expect(store.pin(for: "compte-b") == nil)
        store.erase(for: "compte-a")
        #expect(store.pin(for: "compte-a") == nil)
    }

    // MARK: - Le trousseau refuse d'écrire

    private func store(_ keychain: Keychain, _ unwritten: KernelDepositPinBacklog = KernelDepositPinBacklog()) -> KernelDepositPinKeychain {
        KernelDepositPinKeychain(keychain: keychain, unwritten: unwritten)
    }

    @Test func aPinThatCannotBeWritten_losesItsKeys_requiresTheCode_andKeepsEveryDueWithdrawal() throws {
        let keychain = Keychain(), unwritten = KernelDepositPinBacklog()
        var pin = try pinned()
        pin.owesWithdrawal(of: "message-1")
        try store(keychain, unwritten).save(pin, for: "compte-a")

        keychain.refusesWrites = true
        pin.owesWithdrawal(of: "message-2")
        #expect(throws: Refused.self) { try store(keychain, unwritten).save(pin, for: "compte-a") }

        let held = try #require(store(keychain, unwritten).pin(for: "compte-a"), "toutes les épingles de l'app lisent la même")
        #expect(held.keys.isEmpty)
        #expect(held.vaultId == nil)
        #expect(held.setting == KernelDepositPin.Setting(seal: "s", requiresCode: true, version: 2))
        #expect(held.dueWithdrawals == ["message-1", "message-2"])
        #expect(store(keychain, unwritten).pin(for: "compte-b") == nil)
    }

    @Test func theRefusedPin_isWrittenAsSoonAsTheKeychainAccepts() throws {
        let keychain = Keychain(), unwritten = KernelDepositPinBacklog()
        let pin = try pinned()
        try store(keychain, unwritten).save(pin, for: "compte-a")
        keychain.refusesWrites = true
        #expect(throws: Refused.self) { try store(keychain, unwritten).save(pin, for: "compte-a") }
        keychain.refusesWrites = false
        let held = store(keychain, unwritten).pin(for: "compte-a")

        #expect(held?.keys.isEmpty == true)
        #expect(store(keychain).pin(for: "compte-a") == held, "un prochain lancement ne lit plus l'ancienne")
    }

    @Test func aRefusedWrite_leavesNoOldPinForTheNextLaunch() throws {
        let keychain = Keychain()
        var pin = try pinned()
        try store(keychain).save(pin, for: "compte-a")
        try store(keychain).save(pin, for: "compte-b")
        keychain.refusesWrites = true
        pin.harden()
        #expect(throws: Refused.self) { try store(keychain).save(pin, for: "compte-a") }

        #expect(store(keychain).pin(for: "compte-a") == nil, "au prochain lancement, aucune clé : le code se demande")
        #expect(store(keychain).pin(for: "compte-b") != nil, "l'autre compte garde la sienne")
    }

    /// Le trousseau est le seul à nommer ce message : l'effacer le laisserait dans le Kernel.
    @Test func whileAWithdrawalIsDue_aRefusedWriteErasesNothing() throws {
        let keychain = Keychain()
        var pin = try pinned()
        pin.owesWithdrawal(of: "message-1")
        try store(keychain).save(pin, for: "compte-a")
        keychain.refusesWrites = true
        var hardened = pin
        hardened.harden()
        #expect(throws: Refused.self) { try store(keychain).save(hardened, for: "compte-a") }
        #expect(store(keychain).pin(for: "compte-a") == pin)
    }

    /// Un retrait que l'ancienne ne nomme pas ne la garde pas : elle ne le sauverait pas, et ses clés resserviraient.
    @Test func aWithdrawalTheOldPinDoesNotName_doesNotKeepIt() throws {
        let keychain = Keychain(), unwritten = KernelDepositPinBacklog()
        var pin = try pinned()
        try store(keychain, unwritten).save(pin, for: "compte-a")
        keychain.refusesWrites = true
        pin.owesWithdrawal(of: "message-1")
        #expect(throws: Refused.self) { try store(keychain, unwritten).save(pin, for: "compte-a") }

        #expect(store(keychain).pin(for: "compte-a") == nil, "au prochain lancement, aucune clé : le code se demande")
        #expect(store(keychain, unwritten).pin(for: "compte-a")?.dueWithdrawals == ["message-1"], "l'app ouverte s'en souvient")
    }

    /// Illisible n'est pas vide : l'ancienne nomme peut-être un message à retirer.
    @Test func aKeychainThatCannotBeRead_losesNoDueWithdrawal() throws {
        let keychain = Keychain(), unwritten = KernelDepositPinBacklog()
        var pin = try pinned()
        pin.owesWithdrawal(of: "message-1")
        try store(keychain, unwritten).save(pin, for: "compte-a")
        keychain.refusesReads = true
        keychain.refusesWrites = true
        var hardened = KernelDepositPin()
        hardened.harden()
        #expect(throws: Refused.self) { try store(keychain, unwritten).save(hardened, for: "compte-a") }

        keychain.refusesReads = false
        #expect(store(keychain, unwritten).pin(for: "compte-a")?.dueWithdrawals == ["message-1"])
        #expect(store(keychain).pin(for: "compte-a") == pin)
    }

    @Test func theOldPinOfAnUnreadableKeychain_isGoneOnceItReadsAgain() throws {
        let keychain = Keychain(), unwritten = KernelDepositPinBacklog()
        try store(keychain, unwritten).save(try pinned(), for: "compte-a")
        keychain.refusesReads = true
        keychain.refusesWrites = true
        var hardened = KernelDepositPin()
        hardened.harden()
        #expect(throws: Refused.self) { try store(keychain, unwritten).save(hardened, for: "compte-a") }

        keychain.refusesReads = false
        #expect(store(keychain, unwritten).pin(for: "compte-a")?.keys.isEmpty == true)
        #expect(store(keychain).pin(for: "compte-a") == nil, "au prochain lancement, aucune clé : le code se demande")
    }

    @Test func aPinWrittenAfterARefusal_isTheOneThatCounts() throws {
        let keychain = Keychain(), unwritten = KernelDepositPinBacklog()
        let pin = try pinned()
        keychain.refusesWrites = true
        #expect(throws: Refused.self) { try store(keychain, unwritten).save(pin, for: "compte-a") }
        keychain.refusesWrites = false
        try store(keychain, unwritten).save(pin, for: "compte-a")
        #expect(store(keychain, unwritten).pin(for: "compte-a") == pin)
    }

    @Test func aWithdrawalTheKeychainStillHolds_isNotForgotten() throws {
        let keychain = Keychain(), unwritten = KernelDepositPinBacklog()
        var pin = KernelDepositPin()
        pin.owesWithdrawal(of: "message-1")
        try store(keychain, unwritten).save(pin, for: "compte-a")
        keychain.refusesWrites = true
        #expect(throws: Refused.self) { try store(keychain, unwritten).save(KernelDepositPin(), for: "compte-a") }
        #expect(store(keychain, unwritten).pin(for: "compte-a")?.dueWithdrawals == ["message-1"])
    }

    @Test func leavingTheDevice_erasesTheRefusedPinToo() throws {
        let keychain = Keychain(), unwritten = KernelDepositPinBacklog()
        keychain.refusesWrites = true
        #expect(throws: Refused.self) { try store(keychain, unwritten).save(try pinned(), for: "compte-a") }
        store(keychain, unwritten).erase(for: "compte-a")
        #expect(store(keychain, unwritten).pin(for: "compte-a") == nil)
    }
}
