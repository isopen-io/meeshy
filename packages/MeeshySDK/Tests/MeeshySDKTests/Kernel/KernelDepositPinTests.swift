import CryptoKit
import Foundation
import Testing
@testable import MeeshySDK

/// Ce que l'appareil garde entre deux ouvertures, et ce qui l'efface (conception § 3).
struct KernelDepositPinTests {

    private final class Keychain: KeychainStoring, @unchecked Sendable {
        private let lock = NSLock()
        private var values: [String: String] = [:]
        private func name(_ key: String, _ account: String?) -> String { "\(account ?? "")|\(key)" }
        func save(_ value: String, forKey key: String, account: String?) throws { lock.withLock { values[name(key, account)] = value } }
        func load(forKey key: String, account: String?) -> String? { lock.withLock { values[name(key, account)] } }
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
}
