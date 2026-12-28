import CryptoKit
import Foundation
import Testing
import MeeshyE2EE
@testable import MeeshySDK

/// Les pièces que les témoins de l'ajout sans code partagent : un coffre, un dossier ouvert, un ajout scellé.
enum KernelDepositStage {
    static let box = KernelDepositBox()
    static let vaultId = "0123456789abcdef01234567"

    static func vault(epoch: Int = 1, id: String = vaultId) throws -> KernelDepositVault { try KernelDepositVault(vaultId: id, epoch: epoch) }

    static func seal(_ dek: SymmetricKey, for key: KernelDepositKey, clientItemId: String) throws -> String {
        let aad = try KernelCrypto.depositSealAAD(key.vault, folder: key.folder, clientItemId: clientItemId, keyId: key.keyId)
        return try box.seal(dek, to: KernelCrypto.decode(key.publicKey), aad: aad).base64URLEncodedKernel()
    }

    static func decoded<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try MeeshyCoders.decoder(.api).decode(type, from: Data(json.utf8))
    }
}

/// La preuve : une clé publique ne sert à sceller que si elle va avec la clé privée que seul le code a pu sceller.
struct KernelDepositKeyTests {

    private struct Row: KernelSealedRow {
        let clientItemId: String
        var wrappedDek: String?
        var origin: String?
        var depositSeal: String?
        var depositKeyId: String?
    }

    private let folderKey = KernelCrypto.randomKey()

    private func made(_ folder: String = "IMAGE") throws -> (key: KernelDepositKey, pair: KernelDepositPair) {
        try KernelDepositKey.generated(for: folder, in: KernelDepositStage.vault(), folderKey: folderKey, box: KernelDepositStage.box)
    }

    private func prove(_ pair: KernelDepositPair, in vault: KernelDepositVault? = nil) throws -> KernelDepositKey {
        try KernelDepositKey(proving: pair, in: vault ?? KernelDepositStage.vault(), folderKey: folderKey, box: KernelDepositStage.box)
    }

    // MARK: - La preuve

    @Test func theServerCannotSwapThePublicKey() throws {
        let own = try made().pair
        let theirs = KernelDepositStage.box.generateKeyPair()
        let publicKey = theirs.publicKey.base64URLEncodedKernel()
        #expect(throws: KernelCrypto.Failure.authentication) {
            try prove(KernelDepositPair(folder: "IMAGE", keyId: own.keyId, publicKey: publicKey, sealedPrivateKey: own.sealedPrivateKey))
        }
        #expect(throws: (any Error).self) {
            try prove(KernelDepositPair(folder: "IMAGE", keyId: KernelCrypto.depositKeyId(of: theirs.publicKey), publicKey: publicKey,
                                        sealedPrivateKey: own.sealedPrivateKey))
        }
    }

    /// La clé privée d'une autre paire, scellée sous la même clé de dossier, sous l'empreinte de la première.
    @Test func aPrivateKeyThatDoesNotMatch_isRefused() throws {
        let own = try made().pair
        let other = KernelDepositStage.box.generateKeyPair()
        let sealed = try KernelCrypto.sealDepositSecretKey(other.privateKey, folder: "IMAGE", keyId: own.keyId, in: KernelDepositStage.vault(),
                                                           folderKey: folderKey)
        #expect(throws: KernelCrypto.Failure.authentication) {
            try prove(KernelDepositPair(folder: "IMAGE", keyId: own.keyId, publicKey: own.publicKey, sealedPrivateKey: sealed))
        }
    }

    @Test func aFalseFingerprint_isRefused() throws {
        let fresh = KernelDepositStage.box.generateKeyPair()
        let false43 = String(repeating: "A", count: 43)
        let sealed = try KernelCrypto.sealDepositSecretKey(fresh.privateKey, folder: "IMAGE", keyId: false43, in: KernelDepositStage.vault(),
                                                           folderKey: folderKey)
        #expect(throws: KernelCrypto.Failure.authentication) {
            try prove(KernelDepositPair(folder: "IMAGE", keyId: false43, publicKey: fresh.publicKey.base64URLEncodedKernel(), sealedPrivateKey: sealed))
        }
    }

    @Test func aPairOfAnotherFolder_orOfAVaultRecreatedSince_isRefused() throws {
        let own = try made().pair
        #expect(throws: (any Error).self) {
            try prove(KernelDepositPair(folder: "VIDEO", keyId: own.keyId, publicKey: own.publicKey, sealedPrivateKey: own.sealedPrivateKey))
        }
        #expect(throws: (any Error).self) { try prove(own, in: KernelDepositStage.vault(epoch: 2)) }
    }

    // MARK: - Lire une ligne

    @Test func aRow_opensWhicheverWayItWasAdded() throws {
        let key = try made().key
        let dek = KernelCrypto.randomKey()
        let withCode = Row(clientItemId: "c-1", wrappedDek: try KernelCrypto.wrapItemKey(dek, categoryKey: folderKey, clientItemId: "c-1"))
        let waiting = Row(clientItemId: "c-2", origin: "deposit", depositSeal: try KernelDepositStage.seal(dek, for: key, clientItemId: "c-2"),
                          depositKeyId: key.keyId)
        let converted = Row(clientItemId: "c-3", wrappedDek: try KernelCrypto.wrapDepositedItemKey(dek, folderKey: folderKey, clientItemId: "c-3"),
                            origin: "deposit")
        for row in [withCode, waiting, converted] {
            #expect(try KernelCrypto.itemKey(of: row, folderKey: folderKey, depositKey: key) == dek)
        }
        #expect([withCode, waiting, converted].map(\.isDeposit) == [false, true, true])
    }

    /// L'AAD porte l'origine : la passerelle ne fait pas passer un ajout sans code pour un ajout fait avec, ni l'inverse.
    @Test func aRowThatLiesAboutItsOrigin_doesNotOpen() throws {
        let key = try made().key
        let dek = KernelCrypto.randomKey()
        let disguised = Row(clientItemId: "c-1", wrappedDek: try KernelCrypto.wrapDepositedItemKey(dek, folderKey: folderKey, clientItemId: "c-1"))
        let blamed = Row(clientItemId: "c-1", wrappedDek: try KernelCrypto.wrapItemKey(dek, categoryKey: folderKey, clientItemId: "c-1"),
                         origin: "deposit")
        #expect(throws: (any Error).self) { try KernelCrypto.itemKey(of: disguised, folderKey: folderKey, depositKey: key) }
        #expect(throws: (any Error).self) { try KernelCrypto.itemKey(of: blamed, folderKey: folderKey, depositKey: key) }
    }

    @Test func aDepositSealedForAnotherKey_orWithoutTheProvenKey_doesNotOpen() throws {
        let key = try made().key, other = try made().key
        let row = Row(clientItemId: "c-1", origin: "deposit", depositSeal: try KernelDepositStage.seal(KernelCrypto.randomKey(), for: other, clientItemId: "c-1"),
                      depositKeyId: other.keyId)
        #expect(throws: (any Error).self) { try KernelCrypto.itemKey(of: row, folderKey: folderKey, depositKey: key) }
        #expect(throws: (any Error).self) { try KernelCrypto.itemKey(of: row, folderKey: folderKey, depositKey: nil) }
    }

    // MARK: - Convertir

    private func waiting(_ id: String, _ dek: SymmetricKey, for key: KernelDepositKey, unreadable: Bool = false) throws -> KernelUnconvertedDeposit {
        KernelUnconvertedDeposit(id: id, folder: key.folder, clientItemId: "c-\(id)",
                                 depositSeal: try KernelDepositStage.seal(dek, for: key, clientItemId: "c-\(id)"), depositKeyId: key.keyId,
                                 unreadable: unreadable)
    }

    @Test func aConversion_rewrapsWhatOpens_andDeclaresWhatDoesNot() throws {
        let key = try made().key, stranger = try made().key, closed = try made("VIDEO").key
        let dek = KernelCrypto.randomKey()
        let conversion = KernelDepositConversion(
            of: [try waiting("1", dek, for: key), try waiting("2", dek, for: stranger), try waiting("3", dek, for: stranger, unreadable: true),
                 try waiting("4", dek, for: closed)],
            in: ["IMAGE": KernelDepositFolder(folderKey: folderKey, depositKey: key)])
        #expect(conversion.items.map(\.id) == ["1"])
        #expect(conversion.unreadable == ["2"], "ce que la passerelle sait déjà ne se redit pas, un dossier fermé ne se juge pas")
        let wrapped = try #require(conversion.items.first?.wrappedDek)
        #expect(try KernelCrypto.unwrapDepositedItemKey(wrapped, folderKey: folderKey, clientItemId: "c-1") == dek)
    }

    /// La passerelle efface le sceau d'origine en échange : une enveloppe fausse perdrait l'élément.
    @Test func anEnvelopeThatDoesNotOpenAgain_neverLeaves() throws {
        let key = try made().key
        let page = [try waiting("1", KernelCrypto.randomKey(), for: key)]
        let folders = ["IMAGE": KernelDepositFolder(folderKey: folderKey, depositKey: key)]
        let wrong = KernelDepositConversion(of: page, in: folders) { _, folderKey, id in
            try KernelCrypto.wrapDepositedItemKey(KernelCrypto.randomKey(), folderKey: folderKey, clientItemId: id)
        }
        #expect(wrong.isEmpty)
    }
}
