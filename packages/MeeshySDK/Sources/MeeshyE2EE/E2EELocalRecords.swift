import Foundation

// Ce que cet appareil garde de lui-même dans la base scellée, à côté des
// stores libsignal : le clair de ce qu'il a déchiffré ou envoyé, ses autres
// appareils approuvés, son enrôlement. Rien de tout cela ne part au serveur.

/// Ce que l'appareil sait d'un message chiffré : son clair, ou le fait qu'il
/// n'a pas pu l'ouvrir (spec § 4.1 : une ligne « un message n'a pas pu être
/// déchiffré », jamais un repli en clair ni une demande de renvoi).
public enum E2EEPlaintextEntry: Equatable, Sendable {
    /// Le clair, et l'auteur que libsignal a AUTHENTIFIÉ (la session de son
    /// appareil) — pas celui que le serveur annonce à côté du message.
    case readable(E2EEContent, senderUserId: String)
    /// Ouvert et authentifié, mais pas lisible par CETTE version (IOS-04,
    /// #18947) : ses octets sont gardés, et une version qui sait les lire les
    /// rend lisibles (`reread()`, à chaque lecture).
    case awaitsUpgrade(E2EEKeptPlaintext)
    case undecryptable
}

/// Un clair que libsignal a AUTHENTIFIÉ mais que cette version ne sait pas lire
/// (IOS-04, #18947) : une version future du contenu ou d'un signal (contrat
/// #18940, verdict `future-version`), ou une forme que ce lecteur ne connaît
/// pas. Ses octets — sans le remplissage — sont gardés, scellés, avec ce que
/// l'enveloppe en disait, pour être relus par une version qui sait : jamais
/// affichés à moitié, jamais perdus. Un ancien client relit cette ligne comme
/// « illisible » (état inconnu), sans rien perdre de plus qu'avant.
public struct E2EEKeptPlaintext: Codable, Equatable, Sendable {
    public let bytes: Data
    /// La version annoncée (`v` d'un contenu, `s` d'un signal) quand elle est
    /// FUTURE ; absente pour une forme illisible de la version courante.
    public let version: Int?
    public let isSignal: Bool
    /// La conversation et l'appareil que l'enveloppe annonçait, l'auteur étant
    /// celui que libsignal a authentifié.
    public let conversationId: String
    public let senderUserId: String
    public let senderDeviceId: UInt32

    public init(bytes: Data, version: Int?, isSignal: Bool, conversationId: String, senderUserId: String, senderDeviceId: UInt32) {
        self.bytes = bytes
        self.version = version
        self.isSignal = isSignal
        self.conversationId = conversationId
        self.senderUserId = senderUserId
        self.senderDeviceId = senderDeviceId
    }

    /// Le clair que `decode` sait lire de ces octets, à SA place (même
    /// conversation, même auteur authentifié) ; `nil` sinon — un signal se
    /// relit par la boîte des signaux d'une version qui le connaît, jamais ici.
    public func reread(decode: (Data) throws -> E2EEContent = E2EEContent.decoded(from:)) -> E2EEPlaintextEntry? {
        guard !isSignal, let content = try? decode(bytes), content.belongs(to: conversationId),
              content.isAuthored(by: senderUserId, deviceId: senderDeviceId) else { return nil }
        return .readable(content, senderUserId: senderUserId)
    }
}

extension E2EEPlaintextEntry {
    /// Une entrée gardée pour une version future se RELIT à chaque lecture : la
    /// version qui sait la lire la rend lisible, sans migration à jouer.
    func rereadIfPossible() -> E2EEPlaintextEntry {
        guard case .awaitsUpgrade(let kept) = self, let readable = kept.reread() else { return self }
        return readable
    }
}

extension E2EEPlaintextEntry: Codable {
    private enum CodingKeys: String, CodingKey { case state, content, sender, kept }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        switch try container.decode(String.self, forKey: .state) {
        case "readable":
            self = .readable(
                try container.decode(E2EEContent.self, forKey: .content),
                senderUserId: try container.decode(String.self, forKey: .sender)
            )
        case "awaits-upgrade":
            self = .awaitsUpgrade(try container.decode(E2EEKeptPlaintext.self, forKey: .kept))
        default: self = .undecryptable
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .readable(let content, let senderUserId):
            try container.encode("readable", forKey: .state)
            try container.encode(content, forKey: .content)
            try container.encode(senderUserId, forKey: .sender)
        case .awaitsUpgrade(let kept):
            try container.encode("awaits-upgrade", forKey: .state)
            try container.encode(kept, forKey: .kept)
        case .undecryptable:
            try container.encode("undecryptable", forKey: .state)
        }
    }
}

/// Le clair local, par identifiant de message. Écrit dans la MÊME transaction
/// que le déchiffrement qui l'a produit (`E2EEPlaintextRecords`) : un ratchet
/// qui avance sans que son clair soit rangé perdrait le message à jamais.
public protocol E2EEPlaintextStoring: Sendable {
    func entry(for messageId: String) throws -> E2EEPlaintextEntry?
    func entries(for messageIds: [String]) throws -> [String: E2EEPlaintextEntry]
    func save(_ entry: E2EEPlaintextEntry, for messageId: String) throws
    /// Retire le clair de ces messages : effacé, échu ou consommé, il ne reste
    /// pas sur l'appareil (#13001).
    func remove(_ messageIds: [String]) throws
    /// Les messages dont le coffre tient un clair ou un échec.
    func storedMessageIds() throws -> [String]
    /// Le coffre est-il enrôlé pour le compte qui le demande ?
    func servesItsOwner() throws -> Bool
    /// Quand cette génération de l'appareil a été enrôlée, à l'horloge du
    /// serveur quand il l'a dite (R-3) : un message antérieur n'a aucune
    /// enveloppe pour elle. `nil` si le coffre ne le sait pas, ou n'est pas
    /// celui du compte qui le demande.
    func enrolledAt() throws -> Date?
}

public enum E2EEPlaintextVaultError: Error, Equatable {
    /// Le coffre est celui d'un autre compte que celui qui le demande (#13000).
    case foreignAccount
}

enum E2EEPlaintextRecords {
    static func load(_ messageId: String, in transaction: any E2EERecordTransaction) throws -> E2EEPlaintextEntry? {
        try transaction.load(.plaintext, messageId).map(decoded)
    }

    static func decoded(_ data: Data) throws -> E2EEPlaintextEntry {
        try JSONDecoder().decode(E2EEPlaintextEntry.self, from: data).rereadIfPossible()
    }

    static func save(_ entry: E2EEPlaintextEntry, for messageId: String, in transaction: any E2EERecordTransaction) throws {
        try transaction.save(try JSONEncoder().encode(entry), as: .plaintext, messageId)
    }
}

/// `owner` : le compte de la session ouverte (#13000). Le coffre ne sert alors
/// que si l'enrôlement de CETTE installation est le sien, vérifié dans la
/// transaction qui lit ou écrit : un compte B connecté sur l'appareil de A, tant
/// qu'il ne s'est pas réenrôlé (ce qui efface tout), ne lit ni n'écrit rien du
/// coffre de A. Sans `owner`, l'appelant est l'ouvreur d'enveloppes, déjà
/// construit sur l'enrôlement courant.
public final class E2EEPlaintextVault: E2EEPlaintextStoring {
    private let vault: any E2EERecordVaultProviding
    private let owner: String?

    public init(vault: any E2EERecordVaultProviding, owner: String? = nil) {
        self.vault = vault
        self.owner = owner
    }

    public func entry(for messageId: String) throws -> E2EEPlaintextEntry? {
        try vault.read { transaction in
            guard try serves(in: transaction) else { return nil }
            return try E2EEPlaintextRecords.load(messageId, in: transaction)
        }
    }

    public func entries(for messageIds: [String]) throws -> [String: E2EEPlaintextEntry] {
        try vault.read { transaction in
            guard try serves(in: transaction) else { return [:] }
            return try messageIds.reduce(into: [String: E2EEPlaintextEntry]()) { found, id in
                if let entry = try Self.loaded(id, in: transaction) { found[id] = entry }
            }
        }
    }

    /// Une ligne qui ne se relit pas (scellée sous une autre clé, altérée) ne
    /// masque que son message ; une base illisible, elle, se dit.
    private static func loaded(_ messageId: String, in transaction: any E2EERecordTransaction) throws -> E2EEPlaintextEntry? {
        let line: Data?
        do {
            line = try transaction.load(.plaintext, messageId)
        } catch E2EERecordVaultError.unsealable {
            return nil
        }
        return line.flatMap { try? E2EEPlaintextRecords.decoded($0) }
    }

    public func save(_ entry: E2EEPlaintextEntry, for messageId: String) throws {
        try vault.write { transaction in
            guard try serves(in: transaction) else { throw E2EEPlaintextVaultError.foreignAccount }
            try E2EEPlaintextRecords.save(entry, for: messageId, in: transaction)
        }
    }

    /// Un coffre sans enrôlement ne tient aucun clair (l'enrôlement l'efface) :
    /// il se vide sans refus. Celui d'un autre compte refuse, car un message
    /// d'une conversation partagée porte le même identifiant chez les deux.
    public func remove(_ messageIds: [String]) throws {
        try vault.write { transaction in
            guard try serves(in: transaction) || E2EELocalEnrollmentRecord.load(in: transaction) == nil else {
                throw E2EEPlaintextVaultError.foreignAccount
            }
            try messageIds.forEach { try transaction.remove(.plaintext, $0) }
        }
        // Au mieux : un lecteur actif retarde la troncature, la ligne est déjà
        // retirée et ses octets mis à zéro (`secure_delete`).
        _ = try? vault.compact()
    }

    public func servesItsOwner() throws -> Bool {
        try vault.read { try serves(in: $0) }
    }

    public func enrolledAt() throws -> Date? {
        try vault.read { transaction in
            guard try serves(in: transaction) else { return nil }
            return try E2EELocalEnrollmentRecord.loadDate(in: transaction)
        }
    }

    public func storedMessageIds() throws -> [String] {
        try vault.read { transaction in
            guard try serves(in: transaction) else { return [] }
            return try transaction.keys(of: .plaintext)
        }
    }

    private func serves(in transaction: any E2EERecordTransaction) throws -> Bool {
        guard let owner else { return true }
        return try E2EELocalEnrollmentRecord.load(in: transaction)?.userId == owner
    }
}

/// Mes autres appareils que J'AI approuvés (spec § 3.5), avec la clé
/// d'identité épinglée à l'approbation. Un appareil que le serveur annonce sur
/// mon compte sans approbation locale ne reçoit RIEN : sans cela, un serveur
/// compromis ajouterait un « appareil » pour recevoir une copie de mes messages.
/// L'approbation elle-même (QR du `ScannableFingerprint`) : `E2EEOwnDeviceLinking` (#12976).
public protocol E2EEOwnDeviceApprovalProviding: Sendable {
    func approvedIdentity(of deviceId: UInt32) throws -> Data?
    func approval(of deviceId: UInt32) throws -> E2EEOwnDeviceApproval?
}

/// Une approbation : la clé d'identité épinglée et, quand l'appairage l'a vue,
/// la génération de la place (`registrationId`). Une place reprise par une
/// autre installation n'hérite jamais de l'approbation (#12543).
public struct E2EEOwnDeviceApproval: Codable, Equatable, Sendable {
    public let identityKey: Data
    public let registrationId: UInt32?

    public init(identityKey: Data, registrationId: UInt32?) {
        self.identityKey = identityKey
        self.registrationId = registrationId
    }

    public func covers(registrationId announced: UInt32) -> Bool {
        registrationId.map { $0 == announced } ?? true
    }
}

public final class E2EEOwnDeviceApprovals: E2EEOwnDeviceApprovalProviding {
    private let vault: any E2EERecordVaultProviding

    public init(vault: any E2EERecordVaultProviding) {
        self.vault = vault
    }

    public func approvedIdentity(of deviceId: UInt32) throws -> Data? {
        try approval(of: deviceId)?.identityKey
    }

    public func approval(of deviceId: UInt32) throws -> E2EEOwnDeviceApproval? {
        try vault.read { try Self.approval(deviceId, in: $0) }
    }

    public func approve(deviceId: UInt32, identityKey: Data, registrationId: UInt32? = nil) throws {
        let record = try JSONEncoder().encode(E2EEOwnDeviceApproval(identityKey: identityKey, registrationId: registrationId))
        try vault.write { try $0.save(record, as: .approvedOwnDevice, String(deviceId)) }
    }

    public func revoke(deviceId: UInt32) throws {
        try vault.write { try $0.remove(.approvedOwnDevice, String(deviceId)) }
    }

    public func approvedDeviceIds() throws -> [UInt32] {
        try vault.read { try $0.keys(of: .approvedOwnDevice) }.compactMap(UInt32.init)
    }

    /// La clé épinglée, lue dans la transaction libsignal en cours : c'est là
    /// que `MeeshySignalProtocolStore.isTrustedIdentity` fait respecter
    /// l'approbation, pas dans une lecture séparée qu'un écrivain concurrent
    /// pourrait devancer.
    static func pinned(_ deviceId: UInt32, in transaction: any E2EERecordTransaction) throws -> Data? {
        try approval(deviceId, in: transaction)?.identityKey
    }

    static func approval(_ deviceId: UInt32, in transaction: any E2EERecordTransaction) throws -> E2EEOwnDeviceApproval? {
        try transaction.load(.approvedOwnDevice, String(deviceId)).map { try JSONDecoder().decode(E2EEOwnDeviceApproval.self, from: $0) }
    }
}

/// L'adresse de CET appareil telle que l'annuaire l'a enrôlé.
public struct E2EELocalDevice: Codable, Equatable, Sendable {
    public let userId: String
    public let deviceId: UInt32
    public let registrationId: UInt32

    public init(userId: String, deviceId: UInt32, registrationId: UInt32) {
        self.userId = userId
        self.deviceId = deviceId
        self.registrationId = registrationId
    }

    public var address: E2EEDeviceAddress { E2EEDeviceAddress(userId: userId, deviceId: deviceId) }
}

enum E2EELocalEnrollmentRecord {
    static let key = "current"
    static let dateKey = "enrolledAt"

    static func load(in transaction: any E2EERecordTransaction) throws -> E2EELocalDevice? {
        try transaction.load(.localEnrollment, key).map { try JSONDecoder().decode(E2EELocalDevice.self, from: $0) }
    }

    static func save(_ device: E2EELocalDevice, in transaction: any E2EERecordTransaction) throws {
        try transaction.save(try JSONEncoder().encode(device), as: .localEnrollment, key)
    }

    /// La date d'enrôlement de la génération enregistrée, jamais celle d'une autre.
    static func loadDate(in transaction: any E2EERecordTransaction) throws -> Date? {
        guard let device = try load(in: transaction),
              let dated = try transaction.load(.localEnrollment, dateKey).map({ try JSONDecoder().decode(Dated.self, from: $0) }),
              dated.deviceId == device.deviceId, dated.registrationId == device.registrationId else { return nil }
        return dated.enrolledAt
    }

    static func saveDate(_ date: Date, of device: E2EELocalDevice, in transaction: any E2EERecordTransaction) throws {
        let dated = Dated(deviceId: device.deviceId, registrationId: device.registrationId, enrolledAt: date)
        try transaction.save(try JSONEncoder().encode(dated), as: .localEnrollment, dateKey)
    }

    private struct Dated: Codable {
        let deviceId: UInt32
        let registrationId: UInt32
        let enrolledAt: Date
    }

    static let capabilitiesKey = "capabilities"

    /// Les capacités que la génération enregistrée a ANNONCÉES à l'annuaire ; `[]` pour une génération qui n'en a
    /// annoncé aucune (une version antérieure n'en déclarait pas), jamais celles d'une autre génération.
    static func loadCapabilities(in transaction: any E2EERecordTransaction) throws -> [String] {
        guard let device = try load(in: transaction),
              let announced = try transaction.load(.localEnrollment, capabilitiesKey).map({ try JSONDecoder().decode(Announced.self, from: $0) }),
              announced.deviceId == device.deviceId, announced.registrationId == device.registrationId else { return [] }
        return announced.capabilities
    }

    static func saveCapabilities(_ capabilities: [String], of device: E2EELocalDevice, in transaction: any E2EERecordTransaction) throws {
        let announced = Announced(deviceId: device.deviceId, registrationId: device.registrationId, capabilities: capabilities)
        try transaction.save(try JSONEncoder().encode(announced), as: .localEnrollment, capabilitiesKey)
    }

    private struct Announced: Codable {
        let deviceId: UInt32
        let registrationId: UInt32
        let capabilities: [String]
    }
}
