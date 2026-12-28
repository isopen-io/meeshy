import CryptoKit
import Foundation
import LibSignalClient
import MeeshySDK

/// HPKE (RFC 9180, mode base, X25519-HKDF-SHA256 / HKDF-SHA256 / AES-256-GCM) par libsignal : l'enveloppe d'un élément ajouté
/// au Kernel sans son code (#25158). Le seul endroit de l'app qui scelle ou ouvre un tel ajout.
public struct KernelDepositBox: KernelDepositSealing {
    public init() {}

    public func generateKeyPair() -> (publicKey: Data, privateKey: SymmetricKey) {
        let secret = PrivateKey.generate()
        return (secret.publicKey.serialize(), SymmetricKey(data: secret.serialize()))
    }

    public func publicKey(of privateKey: SymmetricKey) throws -> Data {
        try PrivateKey(privateKey).publicKey.serialize()
    }

    public func seal(_ dek: SymmetricKey, to publicKey: Data, aad: String) throws -> Data {
        try PublicKey(publicKey).seal(dek, info: KernelCrypto.depositInfo, associatedData: Data(aad.utf8))
    }

    public func open(_ sealed: Data, with privateKey: SymmetricKey, aad: String) throws -> SymmetricKey {
        SymmetricKey(data: try Self.open(sealed, with: privateKey, info: Data(KernelCrypto.depositInfo.utf8), aad: Data(aad.utf8)))
    }

    static func open(_ sealed: Data, with privateKey: SymmetricKey, info: Data, aad: Data) throws -> Data {
        try PrivateKey(privateKey).open(sealed, info: info, associatedData: aad)
    }
}
