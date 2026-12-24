import CryptoKit
import Foundation

/// Ce qu'un appareil garde de l'ajout sans code, par compte : les clés PUBLIQUES qu'il a prouvées à une ouverture, et sa
/// mémoire du réglage. Rien n'y est secret ; le Keychain en protège l'INTÉGRITÉ : qui remplace une clé lit les ajouts à venir.
///
/// Tout n'a pas la même durée de vie : les clés s'effacent avec le coffre qu'elles nomment, la mémoire du réglage seulement à
/// la déconnexion, ou quand son sceau ne s'ouvre plus, et un retrait dû quand il est fait.
public struct KernelDepositPin: Codable, Equatable, Sendable {
    public struct Setting: Codable, Equatable, Sendable {
        /// Le dernier sceau vérifié. Absent : aucun ne l'a été.
        public let seal: String?
        public let requiresCode: Bool
        public let version: Int

        public init(seal: String?, requiresCode: Bool, version: Int) {
            self.seal = seal
            self.requiresCode = requiresCode
            self.version = version
        }
    }

    public private(set) var vaultId: String?
    public private(set) var epoch: Int?
    /// Dossier → clé publique prouvée.
    public private(set) var keys: [String: String] = [:]
    public var setting: Setting?
    /// Des messages gardés sans code puis supprimés, que seule une ouverture peut retirer. Des identifiants de la passerelle.
    private var withdrawals: [String]?

    public init() {}

    public var dueWithdrawals: [String] { withdrawals ?? [] }

    public mutating func owesWithdrawal(of id: String) {
        guard !dueWithdrawals.contains(id) else { return }
        withdrawals = dueWithdrawals + [id]
    }

    public mutating func withdrew(_ ids: [String]) {
        let left = dueWithdrawals.filter { !ids.contains($0) }
        withdrawals = left.isEmpty ? nil : left
    }

    /// Une clé d'un autre coffre efface d'abord toutes les anciennes : deux coffres ne se mélangent jamais.
    public mutating func pin(_ key: KernelDepositKey) { pin(key.publicKey, of: key.folder, in: key.vault) }

    /// `publicKey` : prouvée ici, jamais telle que servie.
    public mutating func pin(_ publicKey: String, of folder: String, in vault: KernelDepositVault) {
        enter(vault)
        vaultId = vault.vaultId
        epoch = vault.epoch
        keys[folder] = publicKey
    }

    /// Une ouverture dit quel coffre elle ouvre : les clés d'un autre s'effacent.
    public mutating func enter(_ vault: KernelDepositVault) {
        guard vaultId != vault.vaultId || epoch != vault.epoch else { return }
        forgetKeys()
    }

    public mutating func forget(folder: String) { keys[folder] = nil }

    public mutating func forgetKeys() {
        vaultId = nil
        epoch = nil
        keys = [:]
    }

    /// Durcir ne demande aucune preuve : au pire, on tape le code. Seul un sceau relâche, à une ouverture.
    public mutating func harden() { setting = Self.hardened(setting) }

    /// Un état relu : un coffre qui n'est plus celui des clés les efface, « code exigé » se retient.
    public mutating func read(_ status: KernelStatus) {
        if status.state != .active || status.vaultId != vaultId || status.epoch != epoch { forgetKeys() }
        if status.deposit?.requiresCode == true { harden() }
    }

    static func hardened(_ setting: Setting?) -> Setting {
        Setting(seal: setting?.seal, requiresCode: true, version: setting?.version ?? 0)
    }
}

/// Ce qu'une ouverture conclut du réglage (conception § 7).
public struct KernelDepositSettingVerdict: Equatable, Sendable {
    public let memory: KernelDepositPin.Setting?
    /// `false` : le serveur présente le coffre dont on se souvient sous un autre nom ou une autre époque. Rien ne s'épingle.
    public let trustsTheVault: Bool

    public var requiresCode: Bool { memory?.requiresCode ?? false }
}

/// Le plus strict gagne : le serveur peut imposer le code sur parole, jamais en dispenser.
public enum KernelDepositSettingRule {
    /// `memory` se reconnaît à la CLÉ du coffre, son sceau s'ouvrant ou non sous elle, et pas au nom que le serveur lui donne.
    public static func atOpening(_ served: KernelDepositSettingReply, vault: KernelDepositVault, memory: KernelDepositPin.Setting?,
                                 masterKey: SymmetricKey) -> KernelDepositSettingVerdict {
        let known = memory?.seal.flatMap { try? KernelCrypto.openDepositSetting($0, masterKey: masterKey) }
        // Un sceau qui ne s'ouvre pas est celui d'un autre coffre : on ne s'en souvient plus.
        let kept = memory?.seal != nil && known == nil ? nil : memory
        if let known, known.vault != vault { return verdict(KernelDepositPin.hardened(kept), trustsTheVault: false) }

        guard let seal = served.settingSeal else {
            let wasNeverSet = known == nil && kept?.requiresCode != true
            return verdict(wasNeverSet && !served.requiresCode ? kept : KernelDepositPin.hardened(kept))
        }
        guard let offered = try? KernelCrypto.openDepositSetting(seal, masterKey: masterKey), offered.vault == vault,
              offered.version >= (known?.version ?? 1) else { return verdict(KernelDepositPin.hardened(kept)) }
        // À version égale, les modes se comparent dans les deux sceaux : un durcissement passager se relâche donc ici.
        let keepsKnown = known?.version == offered.version && known?.mode == .codeRequired
        return verdict(KernelDepositPin.Setting(
            seal: keepsKnown ? kept?.seal : seal,
            requiresCode: keepsKnown || offered.mode == .codeRequired || served.requiresCode,
            version: offered.version))
    }

    /// La version d'un nouveau réglage : au-dessus de tout ce que l'appareil connaît.
    public static func nextVersion(memory: KernelDepositPin.Setting?, status: KernelDepositStatus?) -> Int {
        min(max(memory?.version ?? 0, status?.settingVersion ?? 0), Int(Int32.max) - 1) + 1
    }

    private static func verdict(_ memory: KernelDepositPin.Setting?, trustsTheVault: Bool = true) -> KernelDepositSettingVerdict {
        KernelDepositSettingVerdict(memory: memory, trustsTheVault: trustsTheVault)
    }
}

public protocol KernelDepositPinStoring: Sendable {
    func pin(for account: String) -> KernelDepositPin?
    func save(_ pin: KernelDepositPin, for account: String) throws
    func erase(for account: String)
}

/// L'épingle dans le trousseau, un espace par compte : ni sauvegardée, ni emportée sur un autre appareil.
public struct KernelDepositPinKeychain: KernelDepositPinStoring {
    static let key = "kernel.deposit.pin.v1"

    private let keychain: any KeychainStoring

    public init(keychain: any KeychainStoring = KeychainManager.shared) { self.keychain = keychain }

    public func pin(for account: String) -> KernelDepositPin? {
        keychain.load(forKey: Self.key, account: account).flatMap { try? JSONDecoder().decode(KernelDepositPin.self, from: Data($0.utf8)) }
    }

    public func save(_ pin: KernelDepositPin, for account: String) throws {
        try keychain.save(String(decoding: try JSONEncoder().encode(pin), as: UTF8.self), forKey: Self.key, account: account)
    }

    public func erase(for account: String) { keychain.delete(forKey: Self.key, account: account) }
}
