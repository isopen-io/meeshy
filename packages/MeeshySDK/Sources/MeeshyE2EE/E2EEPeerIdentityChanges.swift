import Foundation

/// Ce qui a changé chez un contact, sur CET appareil, et que l'utilisateur n'a
/// pas encore lu (#13196, #24342).
///
/// Référence : X3DH § 4.1 et PQXDH § 4.2 (« Authentication ») : sans comparer
/// les clés d'identité par un autre canal, rien ne distingue le contact d'un
/// serveur qui présente sa propre paire. Signal répond par le numéro de sécurité
/// et par la ligne « le numéro de sécurité a changé » (politique par défaut :
/// accepter et alerter). Le numéro comparable est `E2EESafetyNumbers` (#12520) ; ceci est la
/// ligne.
///
/// Modèle de menace : serveur compromis ACTIF. Il présente une autre clé sous
/// l'adresse d'un appareil connu (`keyReplaced`), ou annonce un appareil de
/// plus sur le compte du contact (`deviceAdded`, puisque chaque appareil a sa
/// propre identité, spec § 3.1). Une clé REMPLACÉE laisse toujours sa trace,
/// qu'il ne peut ni empêcher ni effacer : elle s'écrit dans la transaction du
/// coffre où libsignal range la clé.
///
/// La fenêtre réelle d'un appareil AJOUTÉ. Les appareils d'un contact se
/// connaissent sur deux chemins, chacun son état :
/// - EN RÉCEPTION, depuis sa première enveloppe ouverte sur cet appareil, ma
///   première remise acceptée, ou une clé de lui déjà au coffre quand cette
///   version s'est lancée : un numéro jamais vu qui m'ÉCRIT ensuite se dit ;
/// - À L'ENVOI, depuis ma première remise acceptée (ou la même reprise) : un
///   numéro jamais vu que l'annuaire sert ensuite se dit.
/// Avant, un appareil entre SANS trace : à l'envoi, tous ceux que l'annuaire
/// sert pour ma première remise (un appareil glissé là n'est pas signalé, et
/// recevra mes messages) ; en réception, celui qui m'écrit le tout premier. Un
/// appareil entré ainsi à l'envoi est déjà au coffre quand il m'écrit : sa
/// première enveloppe ne laisse aucune trace non plus.
///
/// `devicesAreKnown` ne ferme donc PAS cette fenêtre : dès qu'un signal du
/// contact a été ouvert, ses appareils sont connus en réception, celui qui est
/// entré sans trace compris. Ce que la fenêtre ne doit jamais permettre — faire
/// vider le coffre — est gardé côté app (`EndToEndSignalErasure`, #24493) : une
/// suppression pour tous n'efface un clair que si elle vient de l'APPAREIL qui
/// l'a écrit, ou d'un appareil dont le numéro de sécurité a été vérifié pour sa
/// clé actuelle, et sans changement non lu. Reste hors de cette garde : le
/// numéro d'appareil n'est pas la clé, donc une clé remplacée sous le numéro de
/// l'auteur, une fois son alerte LUE, efface ce que l'ancienne clé a écrit.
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
    static func parts(of key: String) -> (userId: String, device: Substring)? {
        guard let dot = key.lastIndex(of: ".") else { return nil }
        return (String(key[..<dot]), key[key.index(after: dot)...])
    }

    /// Une trace par appareil : un changement plus récent remplace le précédent,
    /// sous un nouvel identifiant, donc reste à lire.
    static func note(
        _ kind: E2EEPeerIdentityChange.Kind, userId: String, deviceId: UInt32, at date: Date,
        in transaction: any E2EERecordTransaction
    ) throws {
        // Un appareil ajouté n'écrase pas une trace que l'utilisateur n'a pas lue.
        if kind == .deviceAdded, try transaction.load(.remoteIdentityChange, key(userId, deviceId)) != nil { return }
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

    /// Le chemin par lequel une clé arrive : l'annuaire à l'envoi, ou une
    /// enveloppe à la réception. Chacun a son état « appareils connus ».
    enum Path: CaseIterable {
        case sending
        case receiving

        var kind: E2EERecordKind {
            switch self {
            case .sending: .peerDevicesKnown
            case .receiving: .peerReceivingDevicesKnown
            }
        }
    }

    /// Les appareils de ce contact sont-ils connus sur ce chemin ? Avant, ils
    /// s'y apprennent un à un sans rien signaler : à l'envoi, ceux qu'il avait
    /// déjà quand je lui ai écrit pour la première fois ; en réception, celui
    /// qui m'écrit le tout premier.
    static func devicesAreKnown(of userId: String, on path: Path, in transaction: any E2EERecordTransaction) throws -> Bool {
        try transaction.load(path.kind, E2EEAccountId.normalized(userId)) != nil
    }

    /// Les marque connus sur ces chemins, là où ils ne l'étaient pas : une
    /// écriture par contact et par chemin, pas par message.
    static func rememberDevices(of userId: String, on paths: [Path], in transaction: any E2EERecordTransaction) throws {
        for path in paths {
            if try devicesAreKnown(of: userId, on: path, in: transaction) { continue }
            try transaction.save(Data([1]), as: path.kind, E2EEAccountId.normalized(userId))
        }
    }

    /// La clé d'identité connue pour cet appareil. Sous la clé exacte d'abord ;
    /// sinon sous le même compte écrit dans une AUTRE CASSE et le même numéro :
    /// une adresse `BOB.1` servie à la place de `bob.1` désigne le même appareil,
    /// et une autre clé sous elle est une clé remplacée.
    static func knownIdentity(of userId: String, deviceId: UInt32, in transaction: any E2EERecordTransaction) throws -> Data? {
        if let exact = try transaction.load(.remoteIdentity, key(userId, deviceId)) { return exact }
        let alias = try transaction.keys(of: .remoteIdentity).first { candidate in
            guard let parts = parts(of: candidate) else { return false }
            return String(parts.device) == String(deviceId) && E2EEAccountId.same(parts.userId, userId)
        }
        return try alias.flatMap { try transaction.load(.remoteIdentity, $0) }
    }

    // MARK: - Les contacts d'avant le suivi des appareils (#24342)

    /// Jamais un identifiant de compte : aucun compte ne s'écrit avec « : ».
    static let adoptionMarker = "adoption:v1"

    /// Une fois par coffre : tout contact dont une clé est déjà là est tenu pour
    /// connu sur les DEUX chemins. Sans cela, un contact de longue date resterait hors suivi jusqu'à
    /// la prochaine remise, et un appareil glissé d'ici là n'aurait aucune trace.
    /// Rend `false` quand c'était déjà fait.
    @discardableResult
    static func adoptExistingContacts(ownUserId: String, in transaction: any E2EERecordTransaction) throws -> Bool {
        guard try transaction.load(.peerDevicesKnown, adoptionMarker) == nil else { return false }
        let contacts = Set(try transaction.keys(of: .remoteIdentity).compactMap { parts(of: $0)?.userId })
        for contact in contacts where !E2EEAccountId.same(contact, ownUserId) {
            try rememberDevices(of: contact, on: Path.allCases, in: transaction)
        }
        try transaction.save(Data([1]), as: .peerDevicesKnown, adoptionMarker)
        return true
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
    /// Les appareils de `peerUserId` sont connus EN RÉCEPTION : un appareil de
    /// plus qui m'écrirait laisserait une trace. Condition nécessaire d'un geste
    /// destructeur, jamais suffisante : un appareil entré avant cet état n'en
    /// laisse pas. `false` aussi pour le coffre d'un autre compte.
    func devicesAreKnown(of peerUserId: String) throws -> Bool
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

    public func devicesAreKnown(of peerUserId: String) throws -> Bool {
        try vault.read { transaction in
            guard try serves(in: transaction) else { return false }
            return try E2EEPeerIdentityRecords.devicesAreKnown(of: peerUserId, on: .receiving, in: transaction)
        }
    }

    private func serves(in transaction: any E2EERecordTransaction) throws -> Bool {
        guard let owner else { return true }
        return try E2EELocalEnrollmentRecord.load(in: transaction)?.userId == owner
    }
}
