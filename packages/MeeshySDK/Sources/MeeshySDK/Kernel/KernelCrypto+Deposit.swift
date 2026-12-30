import CryptoKit
import Foundation

/// Les octets de l'ajout sans code : AAD, empreintes, enveloppes AES-GCM. Miroir de `packages/shared/types/kernel-deposit.ts`.
extension KernelCrypto {
    /// `info` HPKE du scellement d'une DEK déposée.
    public static let depositInfo = "meeshy-kernel/deposit-dek/v1"
    static let depositSettingAAD = "deposit-setting:v1"

    // MARK: - AAD

    static func depositSecretKeyAAD(_ vault: KernelDepositVault, folder: String, keyId: String) throws -> String {
        try requireDepositKey(folder: folder, keyId: keyId)
        return "deposit-sk:v1|\(vault.vaultId)|\(vault.epoch)|\(folder)|\(keyId)"
    }

    public static func depositSealAAD(_ vault: KernelDepositVault, folder: String, clientItemId: String, keyId: String) throws -> String {
        try requireDepositKey(folder: folder, keyId: keyId)
        try requireClientItemId(clientItemId)
        return "deposit-dek:v1|\(vault.vaultId)|\(vault.epoch)|\(folder)|\(clientItemId)|\(keyId)"
    }

    /// Distincte de `dek:` : un ajout sans code ne passe pas pour un ajout fait avec.
    static func convertedWrapAAD(clientItemId: String) throws -> String {
        try requireClientItemId(clientItemId)
        return "dek-deposited:\(clientItemId):v1"
    }

    private static func requireDepositKey(folder: String, keyId: String) throws {
        guard folder == KernelKept.folder || KernelCategory(rawValue: folder) != nil,
              keyId.utf8.count == 43, keyId.utf8.allSatisfy(isBase64URL) else { throw Failure.malformed }
    }

    private static func requireClientItemId(_ id: String) throws {
        guard (1...128).contains(id.utf8.count), id.utf8.allSatisfy(isBase64URL) else { throw Failure.malformed }
    }

    static func isBase64URL(_ byte: UInt8) -> Bool {
        (48...57).contains(byte) || (65...90).contains(byte) || (97...122).contains(byte) || byte == 45 || byte == 95
    }

    // MARK: - Empreinte, preuve

    public static func depositKeyId(of publicKey: Data) -> String { Data(SHA256.hash(data: publicKey)).base64URLEncodedKernel() }

    /// Comparaison en temps constant.
    static func areSame(_ one: Data, _ other: Data) -> Bool {
        one.count == other.count && zip(one, other).reduce(UInt8(0)) { $0 | ($1.0 ^ $1.1) } == 0
    }

    // MARK: - Enveloppes

    static func sealDepositSecretKey(_ secret: SymmetricKey, folder: String, keyId: String, in vault: KernelDepositVault,
                                     folderKey: SymmetricKey) throws -> String {
        let aad = try depositSecretKeyAAD(vault, folder: folder, keyId: keyId)
        return try seal(secret.withUnsafeBytes { Data($0) }, key: folderKey, aad: aad).base64URLEncodedKernel()
    }

    static func openDepositSecretKey(_ pair: KernelDepositPair, in vault: KernelDepositVault, folderKey: SymmetricKey) throws -> SymmetricKey {
        let aad = try depositSecretKeyAAD(vault, folder: pair.folder, keyId: pair.keyId)
        return SymmetricKey(data: try open(try decode(pair.sealedPrivateKey), key: folderKey, aad: aad))
    }

    static func wrapDepositedItemKey(_ dek: SymmetricKey, folderKey: SymmetricKey, clientItemId: String) throws -> String {
        let aad = try convertedWrapAAD(clientItemId: clientItemId)
        return try seal(dek.withUnsafeBytes { Data($0) }, key: folderKey, aad: aad).base64URLEncodedKernel()
    }

    static func unwrapDepositedItemKey(_ wrapped: String, folderKey: SymmetricKey, clientItemId: String) throws -> SymmetricKey {
        SymmetricKey(data: try open(try decode(wrapped), key: folderKey, aad: try convertedWrapAAD(clientItemId: clientItemId)))
    }

    public static func sealDepositSetting(_ setting: KernelDepositSetting, masterKey: SymmetricKey) throws -> String {
        try seal(Data(setting.text.utf8), key: masterKey, aad: depositSettingAAD).base64URLEncodedKernel()
    }

    static func openDepositSetting(_ sealed: String, masterKey: SymmetricKey) throws -> KernelDepositSetting {
        guard let text = String(data: try open(try decode(sealed), key: masterKey, aad: depositSettingAAD), encoding: .utf8) else {
            throw Failure.malformed
        }
        return try KernelDepositSetting(text: text)
    }

    // MARK: - Lire une ligne

    /// La DEK de `row` sous une autre clé de dossier, avec la même marque : un ajout sans code ne devient pas un ajout fait avec.
    static func wrapItemKey(_ dek: SymmetricKey, like row: some KernelSealedRow, folderKey: SymmetricKey) throws -> String {
        guard row.isDeposit else { return try wrapItemKey(dek, categoryKey: folderKey, clientItemId: row.clientItemId) }
        return try wrapDepositedItemKey(dek, folderKey: folderKey, clientItemId: row.clientItemId)
    }

    /// La DEK d'une ligne, ajoutée avec ou sans le code. `depositKey` : la clé prouvée de son dossier.
    public static func itemKey(of row: some KernelSealedRow, folderKey: SymmetricKey, depositKey: KernelDepositKey?) throws -> SymmetricKey {
        if row.isDeposit, let wrapped = row.wrappedDek {
            return try unwrapDepositedItemKey(wrapped, folderKey: folderKey, clientItemId: row.clientItemId)
        }
        if let wrapped = row.wrappedDek { return try unwrapItemKey(wrapped, categoryKey: folderKey, clientItemId: row.clientItemId) }
        guard row.isDeposit, let depositKey, let sealed = row.depositSeal, let keyId = row.depositKeyId else { throw Failure.malformed }
        return try depositKey.itemKey(sealed: sealed, keyId: keyId, clientItemId: row.clientItemId)
    }
}
