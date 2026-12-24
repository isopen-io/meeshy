import CryptoKit
import Foundation

/// AJOUTER SANS CODE (#25158) : ce que la passerelle sert, ce que l'appareil épingle, et les coutures du scellement.
/// Contrat : `packages/shared/types/kernel-deposit.ts` ; vecteurs : `packages/shared/fixtures/kernel-deposit.vectors.json`.
///
/// Un ajout sans code scelle la DEK d'un élément pour la clé PUBLIQUE de son dossier. La clé privée reste scellée sous la
/// clé du dossier : lire demande toujours le code.

// MARK: - Le fil

/// `deposit` de `GET /me/kernel` ; absent : passerelle ancienne. Des empreintes, jamais une clé.
public struct KernelDepositStatus: Decodable, Sendable, Equatable {
    public struct Folder: Decodable, Sendable, Equatable {
        public let folder: String
        public let keyId: String
    }

    public let available: Bool
    public let requiresCode: Bool
    public let settingVersion: Int
    /// Les ajouts qu'aucune ouverture n'a encore vus.
    public let unconverted: Int
    public let folders: [Folder]
}

/// La paire d'un dossier telle que la passerelle la tient. `publicKey` ne sert à sceller qu'une fois prouvée.
public struct KernelDepositPair: Codable, Sendable, Equatable {
    public let folder: String
    public let keyId: String
    public let publicKey: String
    public let sealedPrivateKey: String

    public init(folder: String, keyId: String, publicKey: String, sealedPrivateKey: String) {
        self.folder = folder
        self.keyId = keyId
        self.publicKey = publicKey
        self.sealedPrivateKey = sealedPrivateKey
    }
}

/// Le réglage tel que la passerelle le sert. `settingSeal` absent : il n'a jamais été touché.
public struct KernelDepositSettingReply: Decodable, Sendable, Equatable {
    public let requiresCode: Bool
    public let settingSeal: String?
    public let settingVersion: Int

    public init(requiresCode: Bool, settingSeal: String?, settingVersion: Int) {
        self.requiresCode = requiresCode
        self.settingSeal = settingSeal
        self.settingVersion = settingVersion
    }
}

/// `deposit` d'une ouverture : l'unique source du coffre et de l'époque des AAD tant qu'elle dure.
public struct KernelDepositGrant: Decodable, Sendable, Equatable {
    public let vaultId: String
    public let epoch: Int
    public let requiresCode: Bool
    public let settingSeal: String?
    public let settingVersion: Int
    public let keys: [KernelDepositPair]

    public var setting: KernelDepositSettingReply {
        KernelDepositSettingReply(requiresCode: requiresCode, settingSeal: settingSeal, settingVersion: settingVersion)
    }
}

/// Une ligne de `GET /me/kernel/deposits/unconverted`.
public struct KernelUnconvertedDeposit: Decodable, Sendable, Equatable {
    public let id: String
    public let folder: String
    public let clientItemId: String
    public let depositSeal: String
    public let depositKeyId: String
    public let unreadable: Bool
}

/// Un ajout ouvert, sa DEK remise sous la clé du dossier.
public struct KernelConvertedDeposit: Encodable, Sendable, Equatable {
    public let id: String
    public let wrappedDek: String

    public init(id: String, wrappedDek: String) {
        self.id = id
        self.wrappedDek = wrappedDek
    }
}

/// Les enveloppes d'une ligne servie, élément ou message gardé.
public protocol KernelSealedRow {
    var clientItemId: String { get }
    /// Absente d'un ajout sans code qu'aucune ouverture n'a converti.
    var wrappedDek: String? { get }
    var origin: String? { get }
    var depositSeal: String? { get }
    var depositKeyId: String? { get }
}

extension KernelSealedRow {
    /// Ajouté sans code. L'AAD le porte : une ligne qui ment sur ce point ne s'ouvre pas.
    public var isDeposit: Bool { origin == "deposit" }
}

// MARK: - Coffre, réglage

/// Un coffre et son époque, vérifiés : rien ne se scelle sous un identifiant mal formé.
public struct KernelDepositVault: Equatable, Sendable {
    public let vaultId: String
    public let epoch: Int

    public init(vaultId: String, epoch: Int) throws {
        guard vaultId.utf8.count == 24, vaultId.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
              epoch >= 1 else { throw KernelCrypto.Failure.malformed }
        self.vaultId = vaultId
        self.epoch = epoch
    }

    /// Celui d'une ouverture ; `nil` si elle n'en dit rien, ou se contredit.
    public init?(of grant: KernelSessionGrant) {
        guard let deposit = grant.deposit, deposit.epoch == grant.epoch,
              let vault = try? KernelDepositVault(vaultId: deposit.vaultId, epoch: deposit.epoch) else { return nil }
        self = vault
    }
}

/// « Demander le code à chaque ajout », tel qu'il se scelle sous la clé maîtresse.
public struct KernelDepositSetting: Equatable, Sendable {
    public enum Mode: String, Sendable {
        case allowed = "ALLOWED"
        case codeRequired = "CODE_REQUIRED"
    }

    private static let prefix = "deposit-setting:v1"

    public let vault: KernelDepositVault
    public let version: Int
    public let mode: Mode

    public init(vault: KernelDepositVault, version: Int, mode: Mode) throws {
        guard version >= 1 else { throw KernelCrypto.Failure.malformed }
        self.vault = vault
        self.version = version
        self.mode = mode
    }

    init(text: String) throws {
        let parts = text.split(separator: "|", omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 5, let epoch = Int(parts[2]), let version = Int(parts[3]), let mode = Mode(rawValue: parts[4]) else {
            throw KernelCrypto.Failure.malformed
        }
        try self.init(vault: KernelDepositVault(vaultId: parts[1], epoch: epoch), version: version, mode: mode)
        guard self.text == text else { throw KernelCrypto.Failure.malformed }
    }

    var text: String { "\(Self.prefix)|\(vault.vaultId)|\(vault.epoch)|\(version)|\(mode.rawValue)" }
}

// MARK: - Coutures

/// HPKE (RFC 9180, mode base). `MeeshySDK` ne lie pas libsignal : la seule implémentation est `KernelDepositBox` (`MeeshyE2EE`).
public protocol KernelDepositSealing: Sendable {
    /// Clé publique sérialisée (33 octets) et clé privée (32 octets).
    func generateKeyPair() -> (publicKey: Data, privateKey: SymmetricKey)
    func publicKey(of privateKey: SymmetricKey) throws -> Data
    func seal(_ dek: SymmetricKey, to publicKey: Data, aad: String) throws -> Data
    func open(_ sealed: Data, with privateKey: SymmetricKey, aad: String) throws -> SymmetricKey
}

public protocol KernelDepositServiceProviding: Sendable {
    /// Rend la paire EN PLACE, qui peut être celle d'un autre appareil.
    func writeDepositKey(folder: String, publicKey: String, sealedPrivateKey: String, session: String) async throws -> KernelDepositPair
    func writeDepositSetting(requiresCode: Bool, settingSeal: String, version: Int, session: String,
                             origin: String?) async throws -> KernelDepositSettingReply
    /// Une page vide dit qu'il n'y a plus rien pour cette session.
    func unconvertedDeposits(after id: String?, session: String) async throws -> [KernelUnconvertedDeposit]
    func convertDeposits(_ items: [KernelConvertedDeposit], unreadable: [String], session: String) async throws
    /// Ne retire que ce que la passerelle tient pour illisible.
    func discardDeposits(_ ids: [String], session: String) async throws
}

// MARK: - La paire prouvée

/// Une clé de dépôt PROUVÉE : seul qui connaît le code a pu sceller sa clé privée sous la clé du dossier. Elle vit en
/// mémoire à côté de la clé du dossier, et s'efface avec elle.
public struct KernelDepositKey: Sendable {
    public let vault: KernelDepositVault
    public let folder: String
    public let keyId: String
    public let publicKey: String
    private let privateKey: SymmetricKey
    private let box: any KernelDepositSealing

    /// Ouvre la clé privée sous la clé du dossier, en recalcule la publique, et la compare à celle qui est servie. Lève sinon.
    public init(proving pair: KernelDepositPair, in vault: KernelDepositVault, folderKey: SymmetricKey,
                box: any KernelDepositSealing) throws {
        let served = try KernelCrypto.decode(pair.publicKey)
        let secret = try KernelCrypto.openDepositSecretKey(pair, in: vault, folderKey: folderKey)
        let own = try box.publicKey(of: secret)
        guard KernelCrypto.areSame(own, served), pair.keyId == KernelCrypto.depositKeyId(of: own) else {
            throw KernelCrypto.Failure.authentication
        }
        self.vault = vault
        folder = pair.folder
        keyId = pair.keyId
        publicKey = own.base64URLEncodedKernel()
        privateKey = secret
        self.box = box
    }

    /// Une paire neuve pour `folder`, qui a déjà passé la preuve : une paire qui la raterait ne part jamais.
    public static func generated(for folder: String, in vault: KernelDepositVault, folderKey: SymmetricKey,
                                 box: any KernelDepositSealing) throws -> (key: KernelDepositKey, pair: KernelDepositPair) {
        let fresh = box.generateKeyPair()
        let keyId = KernelCrypto.depositKeyId(of: fresh.publicKey)
        let pair = KernelDepositPair(
            folder: folder, keyId: keyId, publicKey: fresh.publicKey.base64URLEncodedKernel(),
            sealedPrivateKey: try KernelCrypto.sealDepositSecretKey(fresh.privateKey, folder: folder, keyId: keyId, in: vault,
                                                                    folderKey: folderKey))
        return (try KernelDepositKey(proving: pair, in: vault, folderKey: folderKey, box: box), pair)
    }

    /// La DEK d'un ajout scellé pour CETTE clé.
    func itemKey(sealed: String, keyId: String, clientItemId: String) throws -> SymmetricKey {
        guard keyId == self.keyId else { throw KernelCrypto.Failure.authentication }
        let aad = try KernelCrypto.depositSealAAD(vault, folder: folder, clientItemId: clientItemId, keyId: keyId)
        let dek = try box.open(try KernelCrypto.decode(sealed), with: privateKey, aad: aad)
        guard dek.bitCount == 256 else { throw KernelCrypto.Failure.malformed }
        return dek
    }
}
