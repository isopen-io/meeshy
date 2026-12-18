import Foundation

/// Ce qui a changé chez un contact, sur CET appareil, et que l'utilisateur n'a
/// pas encore lu (#13196, #24342).
///
/// Référence : X3DH § 4.1 et PQXDH § 4.2 (« Authentication ») : sans comparer
/// les clés d'identité par un autre canal, rien ne distingue le contact d'un
/// serveur qui présente sa propre paire. Signal répond par le numéro de sécurité
/// et par la ligne « le numéro de sécurité a changé » (politique par défaut :
/// accepter et alerter). Le numéro comparable arrive avec #12520 ; ceci est la
/// ligne.
///
/// Modèle de menace : serveur compromis ACTIF. Il présente une autre clé sous
/// l'adresse d'un appareil connu (`keyReplaced`), ou annonce un appareil de
/// plus sur le compte du contact (`deviceAdded`, puisque chaque appareil a sa
/// propre identité, spec § 3.1). Il ne peut ni empêcher la trace ni l'effacer :
/// elle s'écrit dans la transaction du coffre où libsignal range la clé.
public struct E2EEPeerIdentityChange: Codable, Equatable, Sendable, Identifiable {
    public enum Kind: String, Codable, Sendable {
        /// La clé d'un appareil DÉJÀ connu a été remplacée : réinstallation sous
        /// le même numéro, ou quelqu'un qui se fait passer pour le contact.
        case keyReplaced = "key-replaced"
        /// Un appareil au numéro jamais vu, chez un contact dont les appareils
        /// étaient connus : un nouveau téléphone, ou un appareil glissé par le serveur.
        case deviceAdded = "device-added"
    }

    /// Distingue deux changements successifs du même appareil : « Compris » ne
    /// marque lu que ce qui était affiché.
    public let id: String
    public let kind: Kind
    public let deviceId: UInt32
    /// L'heure LOCALE du changement : aucun serveur ne la dicte.
    public let changedAt: Date

    public init(id: String, kind: Kind, deviceId: UInt32, changedAt: Date) {
        self.id = id
        self.kind = kind
        self.deviceId = deviceId
        self.changedAt = changedAt
    }
}

/// Les traces, lues et écrites DANS une transaction du coffre : celle de
/// libsignal quand il range une clé, celle de la lecture sinon.
enum E2EEPeerIdentityRecords {
    static let unreadablePrefix = "unreadable:"

    private static func key(_ userId: String, _ deviceId: UInt32) -> String { "\(userId).\(deviceId)" }

    /// Le compte et le numéro d'appareil d'une clé `compte.numéro`.
    private static func parts(of key: String) -> (userId: String, device: Substring)? {
        guard let dot = key.lastIndex(of: ".") else { return nil }
        return (String(key[..<dot]), key[key.index(after: dot)...])
    }

    /// Une trace par appareil : un changement plus récent remplace le précédent,
    /// sous un nouvel identifiant, donc reste à lire.
    static func note(
        _ kind: E2EEPeerIdentityChange.Kind, userId: String, deviceId: UInt32, at date: Date,
        in transaction: any E2EERecordTransaction
    ) throws {
        let change = E2EEPeerIdentityChange(id: UUID().uuidString, kind: kind, deviceId: deviceId, changedAt: date)
        try transaction.save(try JSONEncoder().encode(change), as: .remoteIdentityChange, key(userId, deviceId))
    }

    /// Les changements non lus des appareils de `userId`, du plus ancien au plus récent.
    static func unread(of userId: String, in transaction: any E2EERecordTransaction) throws -> [E2EEPeerIdentityChange] {
        try keys(of: userId, in: transaction)
            .map { load($0, in: transaction) }
            .sorted { ($0.changedAt, $0.id) < ($1.changedAt, $1.id) }
    }

    /// L'utilisateur a lu `ids` ; un changement survenu depuis, sous un autre
    /// identifiant, reste à lire.
    static func acknowledge(_ ids: Set<String>, of userId: String, in transaction: any E2EERecordTransaction) throws {
        try keys(of: userId, in: transaction)
            .filter { ids.contains(load($0, in: transaction).id) }
            .forEach { try transaction.remove(.remoteIdentityChange, $0) }
    }

    private static func keys(of userId: String, in transaction: any E2EERecordTransaction) throws -> [String] {
        try transaction.keys(of: .remoteIdentityChange).filter { key in
            parts(of: key).map { E2EEAccountId.same($0.userId, userId) } ?? false
        }
    }

    /// Une trace qui ne se relit pas reste NON LUE : elle ne se tait pas, et ne
    /// fait pas taire celles des autres appareils. Elle se dit comme le cas le
    /// plus grave, une clé remplacée.
    private static func load(_ key: String, in transaction: any E2EERecordTransaction) -> E2EEPeerIdentityChange {
        if let raw = try? transaction.load(.remoteIdentityChange, key),
           let change = try? JSONDecoder().decode(E2EEPeerIdentityChange.self, from: raw) {
            return change
        }
        let deviceId = parts(of: key).flatMap { UInt32(String($0.device)) } ?? 0
        return E2EEPeerIdentityChange(
            id: unreadablePrefix + key, kind: .keyReplaced, deviceId: deviceId, changedAt: Date(timeIntervalSince1970: 0)
        )
    }

    // MARK: - Les appareils connus d'un contact (#24342)

    /// Les appareils de ce contact sont-ils connus ? Ils le sont depuis la
    /// première remise qui les a tous servis (`E2EEMessageSealer`). Avant, les
    /// appareils d'un contact s'apprennent un à un sans rien signaler : le tout
    /// premier, et ceux qu'il avait déjà quand la conversation a commencé.
    static func devicesAreKnown(of userId: String, in transaction: any E2EERecordTransaction) throws -> Bool {
        try transaction.load(.peerDevicesKnown, E2EEAccountId.normalized(userId)) != nil
    }

    static func rememberDevices(of userId: String, in transaction: any E2EERecordTransaction) throws {
        try transaction.save(Data([1]), as: .peerDevicesKnown, E2EEAccountId.normalized(userId))
    }
}

/// Ce que l'app lit et acquitte des changements d'un contact. Le fil d'un
/// tête-à-tête chiffré de bout en bout le DIT jusqu'à ce que l'utilisateur le
/// lise ; la décision d'affichage est à l'app.
public protocol E2EEPeerSecurityAlertProviding: Sendable {
    /// Les changements non lus de `peerUserId` ; rien si le coffre n'est pas
    /// celui du compte qui le demande.
    func unread(of peerUserId: String) throws -> [E2EEPeerIdentityChange]
    /// Marque lus ces changements-là, et eux seuls.
    func acknowledge(_ ids: Set<String>, of peerUserId: String) throws
}

/// `owner` : le compte de la session ouverte (#13000). Les traces d'un coffre
/// enrôlé pour un autre compte ne se lisent ni ne s'acquittent.
public final class E2EEPeerSecurityAlerts: E2EEPeerSecurityAlertProviding {
    private let vault: any E2EERecordVaultProviding
    private let owner: String?

    public init(vault: any E2EERecordVaultProviding, owner: String? = nil) {
        self.vault = vault
        self.owner = owner
    }

    public func unread(of peerUserId: String) throws -> [E2EEPeerIdentityChange] {
        try vault.read { transaction in
            guard try serves(in: transaction) else { return [] }
            return try E2EEPeerIdentityRecords.unread(of: peerUserId, in: transaction)
        }
    }

    public func acknowledge(_ ids: Set<String>, of peerUserId: String) throws {
        guard !ids.isEmpty else { return }
        try vault.write { transaction in
            guard try serves(in: transaction) else { throw E2EEPlaintextVaultError.foreignAccount }
            try E2EEPeerIdentityRecords.acknowledge(ids, of: peerUserId, in: transaction)
        }
    }

    private func serves(in transaction: any E2EERecordTransaction) throws -> Bool {
        guard let owner else { return true }
        return try E2EELocalEnrollmentRecord.load(in: transaction)?.userId == owner
    }
}
