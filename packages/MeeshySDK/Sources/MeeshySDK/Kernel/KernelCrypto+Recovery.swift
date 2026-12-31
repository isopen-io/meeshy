import CryptoKit
import Foundation

/// La copie de la clé d'un dossier à code propre, sous la clé maîtresse SEULE (#26902) : le code du Kernel suffit alors à rouvrir ce
/// dossier, donc à lui poser un autre code ou à le lui retirer.
///
/// Clé dérivée pour ce seul usage (HKDF-SHA256, RFC 5869, `info`), données associées liées au dossier et à l'époque du coffre : elle ne
/// passe ni pour l'enveloppe d'un dossier qui hérite, ni d'un dossier à l'autre, ni d'un coffre recréé à l'ancien.
public extension KernelCrypto {
    static func recoveryWrappingKey(masterKey: SymmetricKey, folder: String) throws -> SymmetricKey {
        HKDF<SHA256>.deriveKey(inputKeyMaterial: try live(masterKey), salt: salt, info: Data("ck-recovery:\(folder)".utf8), outputByteCount: 32)
    }

    static func sealRecoveryKey(_ categoryKey: SymmetricKey, masterKey: SymmetricKey, folder: String, epoch: Int) throws -> String {
        try seal(live(categoryKey).withUnsafeBytes { Data($0) }, key: recoveryWrappingKey(masterKey: masterKey, folder: folder),
                 aad: recoveryAAD(folder, epoch)).base64URLEncodedKernel()
    }

    static func openRecoveryKey(_ sealed: String, masterKey: SymmetricKey, folder: String, epoch: Int) throws -> SymmetricKey {
        try live(SymmetricKey(data: try open(try decode(sealed), key: recoveryWrappingKey(masterKey: masterKey, folder: folder),
                                             aad: recoveryAAD(folder, epoch))))
    }

    private static func recoveryAAD(_ folder: String, _ epoch: Int) -> String { "ck-recovery:\(folder):\(epoch):v\(version)" }
}

public extension KernelCodeDoor {
    /// La copie qui accompagne un nouveau code ; `nil` pour le coffre, ou sans époque connue : la passerelle efface alors l'ancienne.
    func recoveryKey(epoch: Int?) throws -> String? {
        guard let epoch else { return nil }
        switch self {
        case .vault: return nil
        case .category(_, let key, let masterKey), .separate(_, let key, let masterKey):
            return try KernelCrypto.sealRecoveryKey(key, masterKey: masterKey, folder: target, epoch: epoch)
        }
    }
}

/// Un changement de code, identique à l'essai et à la fin : la passerelle refuse sinon.
public struct KernelCodeChange: Sendable, Equatable {
    public let target: String
    public let mode: KernelCategoryMode
    /// L'enregistrement OPAQUE ; `nil` : le dossier revient au code du Kernel.
    public let registrationRecord: String?
    public let wrappedKey: String
    public let recoveryKey: String?

    public init(target: String, mode: KernelCategoryMode, registrationRecord: String?, wrappedKey: String, recoveryKey: String? = nil) {
        self.target = target
        self.mode = mode
        self.registrationRecord = registrationRecord
        self.wrappedKey = wrappedKey
        self.recoveryKey = recoveryKey
    }
}
