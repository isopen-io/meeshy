import CryptoKit
import Foundation
import os

// MARK: - Provenance

/// Une DEK scellée pour la clé publique d'un dossier, et le coffre pour qui elle l'est.
public struct KernelDepositSeal: Equatable, Sendable {
    public let vaultId: String
    public let epoch: Int
    public let folder: String
    public let keyId: String
    public let value: String
}

/// Par quel parcours un élément pas encore gardé a commencé. Son identifiant client a laissé une ligne sur la passerelle : le
/// déposer après l'avoir commencé avec le code le laisserait illisible.
public enum KernelDepositProvenance: Equatable, Sendable {
    case none
    case session
    case deposit(KernelDepositSeal)
}

/// La provenance d'UN élément. Elle s'écrit quand le premier appel part, avant sa réponse, et ne revient jamais du code au dépôt.
public final class KernelDepositOrigin: Sendable {
    public struct StartedWithCode: Error, Equatable {}

    private let state = OSAllocatedUnfairLock(initialState: KernelDepositProvenance.none)

    public init() {}

    public var provenance: KernelDepositProvenance { state.withLock { $0 } }

    public func startsWithCode() { state.withLock { $0 = .session } }

    /// Le sceau de l'élément : le même à chaque essai, que la passerelle y reconnaisse le sien.
    public func seal(_ dek: SymmetricKey, clientItemId: String, folder: String, under pin: KernelDepositPin,
                     box: any KernelDepositSealing) throws -> KernelDepositSeal {
        let known = provenance
        guard known != .session else { throw StartedWithCode() }
        if case .deposit(let seal) = known, pin.accepts(seal, for: folder) { return seal }
        let seal = try pin.seal(dek, clientItemId: clientItemId, folder: folder, box: box)
        return try state.withLock {
            guard $0 != .session else { throw StartedWithCode() }
            $0 = .deposit(seal)
            return seal
        }
    }
}

extension KernelDepositPin {
    /// L'empreinte de la clé épinglée d'un dossier, RECALCULÉE ici : celle que le statut sert ne fait que s'y comparer.
    public func keyId(of folder: String) -> String? {
        keys[folder].flatMap { try? KernelCrypto.decode($0) }.map(KernelCrypto.depositKeyId(of:))
    }

    func accepts(_ seal: KernelDepositSeal, for folder: String) -> Bool {
        seal.folder == folder && seal.vaultId == vaultId && seal.epoch == epoch && seal.keyId == keyId(of: folder)
    }

    /// Scelle pour la clé ÉPINGLÉE du dossier, sous le coffre et l'époque de l'épingle. Sans eux, rien ne se scelle.
    func seal(_ dek: SymmetricKey, clientItemId: String, folder: String, box: any KernelDepositSealing) throws -> KernelDepositSeal {
        guard let vaultId, let epoch, let publicKey = keys[folder] else { throw KernelCrypto.Failure.malformed }
        let vault = try KernelDepositVault(vaultId: vaultId, epoch: epoch)
        let raw = try KernelCrypto.decode(publicKey)
        let keyId = KernelCrypto.depositKeyId(of: raw)
        let aad = try KernelCrypto.depositSealAAD(vault, folder: folder, clientItemId: clientItemId, keyId: keyId)
        return KernelDepositSeal(vaultId: vaultId, epoch: epoch, folder: folder, keyId: keyId,
                                 value: try box.seal(dek, to: raw, aad: aad).base64URLEncodedKernel())
    }
}

// MARK: - La porte

/// Ce lot s'ajoute-t-il sans code (conception § 9.1) ? Une règle pure : la même réponse pour les mêmes faits.
public enum KernelDepositGate {
    public enum Decision: Equatable, Sendable {
        case deposit(KernelDepositPin)
        case code(Reason)
    }

    public enum Reason: Equatable, Sendable {
        /// Un élément pas encore gardé du lot a commencé avec le code.
        case startedWithCode
        /// « Demander le code à chaque ajout ».
        case codeRequired
        /// Aucune clé prouvée ici pour l'un des dossiers.
        case neverOpenedHere
        /// Aucun état lisible : la seule raison qu'une lecture puisse lever.
        case statusUnknown
        /// Pas de coffre actif, pas prêt, ou en pause.
        case vaultNotReady
        /// Une passerelle plus ancienne, ou la fonction coupée.
        case unavailable
        /// Le coffre ou la clé servis ne sont pas ceux de l'épingle.
        case notThePinnedOne
    }

    public static func decide(folders: Set<String>, started: [KernelDepositProvenance] = [], status: KernelStatus?,
                              pin: KernelDepositPin?, now: Date = Date()) -> Decision {
        if started.contains(.session) { return .code(.startedWithCode) }
        if pin?.setting?.requiresCode == true { return .code(.codeRequired) }
        guard let pin, !folders.isEmpty, folders.allSatisfy({ pin.keys[$0] != nil }) else { return .code(.neverOpenedHere) }
        guard let status else { return .code(.statusUnknown) }
        guard status.state == .active, status.ready == true, (status.lockedUntil ?? .distantPast) <= now else { return .code(.vaultNotReady) }
        guard let deposit = status.deposit, deposit.available else { return .code(.unavailable) }
        guard !deposit.requiresCode else { return .code(.codeRequired) }
        guard let vaultId = pin.vaultId, let epoch = pin.epoch, status.vaultId == vaultId, status.epoch == epoch else { return .code(.notThePinnedOne) }
        let served = Dictionary(deposit.folders.map { ($0.folder, $0.keyId) }, uniquingKeysWith: { first, _ in first })
        guard folders.allSatisfy({ pin.keyId(of: $0) != nil && pin.keyId(of: $0) == served[$0] }) else { return .code(.notThePinnedOne) }
        return .deposit(pin)
    }
}
