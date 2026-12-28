import CryptoKit
import Foundation
import Testing
@testable import MeeshyE2EE
@testable import MeeshySDK

/// Rejoue `packages/shared/fixtures/kernel-deposit.vectors.json`, que la passerelle, le web et Android rejouent aussi : un
/// ajout sans code scellé sur un appareil s'ouvre sur l'autre, et rien de ce que le contrat refuse ne s'ouvre ici.
struct KernelDepositVectorsTests {

    private struct Scope: Decodable {
        let vaultId: String; let epoch: Int; let folder: String; let keyId: String; let clientItemId: String?; let text: String
        var vault: KernelDepositVault { get throws { try KernelDepositVault(vaultId: vaultId, epoch: epoch) } }
    }
    private struct ItemText: Decodable { let clientItemId: String; let text: String }
    private struct SettingText: Decodable { let vaultId: String; let epoch: Int; let version: Int; let mode: String; let text: String }
    private struct Aad: Decodable {
        let sealedPrivateKey: [Scope]; let depositSeal: [Scope]; let convertedWrap: [ItemText]; let setting: [SettingText]
    }
    private struct Malformed: Decodable { let vaultId: [String]; let epoch: [Int]; let clientItemId: [String]; let keyId: [String] }
    private struct KeyIdentity: Decodable { let publicKeyHex: String; let publicKey: String; let keyId: String }
    private struct SealedSecret: Decodable {
        let vaultId: String; let epoch: Int; let folder: String; let keyId: String
        let categoryKeyHex: String; let sealed: String; let privateKeyHex: String; let publicKey: String
    }
    private struct Seal: Decodable {
        let sealedBy: String; let vaultId: String; let epoch: Int; let folder: String; let keyId: String; let clientItemId: String
        let privateKeyHex: String; let publicKey: String; let aad: String; let sealed: String; let dekHex: String
    }
    private struct Wrap: Decodable { let clientItemId: String; let categoryKeyHex: String; let sealed: String; let dekHex: String }
    private struct SettingSeal: Decodable {
        let vaultId: String; let epoch: Int; let version: Int; let mode: String; let masterKeyHex: String; let sealed: String
    }
    private struct RefusedSeal: Decodable { let why: String; let privateKeyHex: String; let info: String; let aad: String; let sealed: String }
    private struct RefusedBox: Decodable { let why: String; let keyHex: String; let aad: String; let sealed: String }
    private struct Refused: Decodable { let depositSeal: [RefusedSeal]; let aesGcm: [RefusedBox] }
    private struct CfrgFirst: Decodable { let aadHex: String; let ctHex: String; let ptHex: String }
    private struct CfrgSecond: Decodable { let aadHex: String; let ctHex: String }
    private struct Cfrg: Decodable {
        let privateKeyHex: String; let infoHex: String; let encHex: String; let first: CfrgFirst; let secondIsRefused: CfrgSecond
    }
    private struct Vectors: Decodable {
        let info: String; let settingAad: String; let keyId: [KeyIdentity]; let aad: Aad; let malformed: Malformed
        let sealedPrivateKey: SealedSecret; let depositSeal: [Seal]; let convertedWrap: Wrap; let settingSeal: SettingSeal
        let refused: Refused; let cfrg: Cfrg
    }

    /// `packages/MeeshySDK/Tests/MeeshySDKTests/Kernel/…` : **5** composants à retirer pour atteindre `packages/`.
    private static func load() throws -> Vectors {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { url.deleteLastPathComponent() }
        return try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url.appendingPathComponent("shared/fixtures/kernel-deposit.vectors.json")))
    }

    private static func bytes(_ hex: String) -> Data {
        var data = Data()
        var index = hex.startIndex
        while index < hex.endIndex {
            let next = hex.index(index, offsetBy: 2)
            data.append(UInt8(hex[index..<next], radix: 16) ?? 0)
            index = next
        }
        return data
    }

    private static func key(_ hex: String) -> SymmetricKey { SymmetricKey(data: bytes(hex)) }

    // MARK: - Octets

    @Test func theAads_areTheOnesOfTheOtherClients() throws {
        let v = try Self.load()
        #expect(KernelCrypto.depositInfo == v.info)
        #expect(KernelCrypto.depositSettingAAD == v.settingAad)
        for scope in v.aad.sealedPrivateKey {
            #expect(try KernelCrypto.depositSecretKeyAAD(scope.vault, folder: scope.folder, keyId: scope.keyId) == scope.text)
        }
        for scope in v.aad.depositSeal {
            let clientItemId = try #require(scope.clientItemId)
            #expect(try KernelCrypto.depositSealAAD(scope.vault, folder: scope.folder, clientItemId: clientItemId, keyId: scope.keyId) == scope.text)
        }
        for item in v.aad.convertedWrap {
            #expect(try KernelCrypto.convertedWrapAAD(clientItemId: item.clientItemId) == item.text)
        }
        for setting in v.aad.setting {
            let mode = try #require(KernelDepositSetting.Mode(rawValue: setting.mode))
            let vault = try KernelDepositVault(vaultId: setting.vaultId, epoch: setting.epoch)
            #expect(try KernelDepositSetting(vault: vault, version: setting.version, mode: mode).text == setting.text)
        }
    }

    /// Une AAD mal formée scellerait un élément que personne ne rouvrirait : elle lève.
    @Test func aMalformedIdentifier_isRefusedBeforeAnySeal() throws {
        let v = try Self.load()
        let good = try #require(v.aad.depositSeal.first)
        let clientItemId = try #require(good.clientItemId)
        let vault = try good.vault
        for vaultId in v.malformed.vaultId {
            #expect(throws: KernelCrypto.Failure.malformed) { try KernelDepositVault(vaultId: vaultId, epoch: 1) }
        }
        for epoch in v.malformed.epoch {
            #expect(throws: KernelCrypto.Failure.malformed) { try KernelDepositVault(vaultId: good.vaultId, epoch: epoch) }
        }
        for keyId in v.malformed.keyId {
            #expect(throws: KernelCrypto.Failure.malformed) {
                try KernelCrypto.depositSealAAD(vault, folder: good.folder, clientItemId: clientItemId, keyId: keyId)
            }
        }
        for item in v.malformed.clientItemId {
            #expect(throws: KernelCrypto.Failure.malformed) {
                try KernelCrypto.depositSealAAD(vault, folder: good.folder, clientItemId: item, keyId: good.keyId)
            }
            #expect(throws: KernelCrypto.Failure.malformed) { try KernelCrypto.convertedWrapAAD(clientItemId: item) }
        }
        #expect(throws: KernelCrypto.Failure.malformed) {
            try KernelCrypto.depositSealAAD(vault, folder: "SECRETS", clientItemId: clientItemId, keyId: good.keyId)
        }
    }

    @Test func theFingerprintOfAKey_isTheOneOfTheOtherClients() throws {
        for key in try Self.load().keyId {
            #expect(Self.bytes(key.publicKeyHex).base64URLEncodedKernel() == key.publicKey)
            #expect(KernelCrypto.depositKeyId(of: Self.bytes(key.publicKeyHex)) == key.keyId)
        }
    }

    // MARK: - Ouvrir

    @Test func aPairFromAnotherClient_passesTheProof_andOpensEveryDeposit() throws {
        let v = try Self.load()
        let secret = v.sealedPrivateKey
        let vault = try KernelDepositVault(vaultId: secret.vaultId, epoch: secret.epoch)
        let pair = KernelDepositPair(folder: secret.folder, keyId: secret.keyId, publicKey: secret.publicKey, sealedPrivateKey: secret.sealed)
        let key = try KernelDepositKey(proving: pair, in: vault, folderKey: Self.key(secret.categoryKeyHex), box: KernelDepositBox())
        #expect(key.publicKey == secret.publicKey)
        #expect(Set(v.depositSeal.map(\.sealedBy)).isSuperset(of: ["node", "hpke-js", "ios", "android"]))
        for seal in v.depositSeal {
            let dek = try key.itemKey(sealed: seal.sealed, keyId: seal.keyId, clientItemId: seal.clientItemId)
            #expect(dek == Self.key(seal.dekHex), "\(seal.sealedBy)")
        }
    }

    @Test func aConvertedItemKey_andTheSetting_openAcrossClients() throws {
        let v = try Self.load()
        let wrap = v.convertedWrap
        let dek = try KernelCrypto.unwrapDepositedItemKey(wrap.sealed, folderKey: Self.key(wrap.categoryKeyHex), clientItemId: wrap.clientItemId)
        #expect(dek == Self.key(wrap.dekHex))

        let setting = try KernelCrypto.openDepositSetting(v.settingSeal.sealed, masterKey: Self.key(v.settingSeal.masterKeyHex))
        #expect(setting.vault.vaultId == v.settingSeal.vaultId)
        #expect(setting.vault.epoch == v.settingSeal.epoch)
        #expect(setting.version == v.settingSeal.version)
        #expect(setting.mode.rawValue == v.settingSeal.mode)
    }

    @Test func everythingTheContractRefuses_isRefusedHere() throws {
        let refused = try Self.load().refused
        #expect(!refused.depositSeal.isEmpty)
        for item in refused.depositSeal {
            #expect(throws: (any Error).self, "\(item.why)") {
                try KernelDepositBox.open(KernelCrypto.decode(item.sealed), with: Self.key(item.privateKeyHex),
                                          info: Data(item.info.utf8), aad: Data(item.aad.utf8))
            }
        }
        for item in refused.aesGcm {
            #expect(throws: (any Error).self, "\(item.why)") {
                try KernelCrypto.open(KernelCrypto.decode(item.sealed), key: Self.key(item.keyHex), aad: item.aad)
            }
        }
    }

    /// Le vecteur officiel du CFRG : le format de libsignal est un octet de type, `enc`, puis le chiffré. Un second message du
    /// même contexte ne s'ouvre pas : chaque scellement est à usage unique.
    @Test func theOfficialHpkeVector_opensThroughLibsignal() throws {
        let cfrg = try Self.load().cfrg
        let secret = Self.key(cfrg.privateKeyHex)
        let info = Self.bytes(cfrg.infoHex)
        let envelope = { (ciphertext: String) in Data([1]) + Self.bytes(cfrg.encHex) + Self.bytes(ciphertext) }
        let plain = try KernelDepositBox.open(envelope(cfrg.first.ctHex), with: secret, info: info, aad: Self.bytes(cfrg.first.aadHex))
        #expect(plain == Self.bytes(cfrg.first.ptHex))
        #expect(throws: (any Error).self) {
            try KernelDepositBox.open(envelope(cfrg.secondIsRefused.ctHex), with: secret, info: info, aad: Self.bytes(cfrg.secondIsRefused.aadHex))
        }
    }

    // MARK: - Sceller

    @Test func whatThisPhoneSeals_hasTheSizesTheGatewayExpects_andOpensAgain() throws {
        let vault = try KernelDepositVault(vaultId: "0123456789abcdef01234567", epoch: 1)
        let folderKey = KernelCrypto.randomKey(), masterKey = KernelCrypto.randomKey(), dek = KernelCrypto.randomKey()
        let box = KernelDepositBox()
        let made = try KernelDepositKey.generated(for: "IMAGE", in: vault, folderKey: folderKey, box: box)
        #expect(made.pair.publicKey.count == 44)
        #expect(made.pair.keyId.count == 43)
        #expect(made.pair.sealedPrivateKey.count == 80)

        let aad = try KernelCrypto.depositSealAAD(vault, folder: "IMAGE", clientItemId: "c-1", keyId: made.key.keyId)
        let fresh = try box.seal(dek, to: KernelCrypto.decode(made.key.publicKey), aad: aad)
        #expect(fresh.count == 81, "l'octet de type, la clé encapsulée, la clé d'élément scellée et son étiquette")
        #expect(fresh.first == 0x01, "le type que les autres plateformes attendent")
        let sealed = fresh.base64URLEncodedKernel()
        #expect(sealed.count == 108)
        #expect(try made.key.itemKey(sealed: sealed, keyId: made.key.keyId, clientItemId: "c-1") == dek)
        #expect(throws: (any Error).self) { try made.key.itemKey(sealed: sealed, keyId: made.key.keyId, clientItemId: "c-2") }

        #expect(try KernelCrypto.wrapDepositedItemKey(dek, folderKey: folderKey, clientItemId: "c-1").count == 80)
        let setting = try KernelDepositSetting(vault: vault, version: 4, mode: .allowed)
        let seal = try KernelCrypto.sealDepositSetting(setting, masterKey: masterKey)
        #expect(seal.count <= 256)
        #expect(try KernelCrypto.openDepositSetting(seal, masterKey: masterKey) == setting)
    }
}
