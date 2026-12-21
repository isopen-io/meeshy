import CryptoKit
import Foundation
import GRDB
import MeeshySDK
import LibSignalClient

/// Ce que range un store libsignal : chaque enregistrement sérialisé par
/// libsignal, sous une sorte et une clé.
public enum E2EERecordKind: String, CaseIterable, Sendable {
    case session
    case remoteIdentity
    case preKey
    case signedPreKey
    case kyberPreKey
    case kyberLastResortMarker
    case kyberBaseKeySeen
    case senderKey
    case keyIdCounter
    /// Le CLAIR d'un message déchiffré sur cet appareil, par identifiant de
    /// message (spec § 4.4) : c'est lui qui rend l'historique lisible une fois
    /// l'enveloppe effacée du serveur. Scellé comme toute ligne.
    case plaintext
    /// Mes autres appareils approuvés localement (spec § 3.5), par numéro.
    case approvedOwnDevice
    /// L'enrôlement de cette installation auprès de l'annuaire (compte, numéro).
    case localEnrollment
    /// Un SIGNAL reçu (#13142), par identifiant de signal : rangé avec le
    /// déchiffrement, appliqué puis réglé par l'app (`E2EESignalInbox`).
    case signal
    /// Un changement chez un contact que l'utilisateur n'a pas encore lu
    /// (#13196, #24342), par adresse d'appareil : sa clé remplacée, ou un
    /// appareil ajouté (`E2EEPeerIdentityChange`).
    case remoteIdentityChange
    /// Les appareils d'un contact sont CONNUS À L'ENVOI depuis ma première
    /// remise acceptée (#24342), par compte : un numéro jamais vu que l'annuaire
    /// sert ensuite est un ajout.
    case peerDevicesKnown
    /// Les appareils d'un contact sont CONNUS EN RÉCEPTION (#24342), par compte,
    /// depuis sa première enveloppe ouverte ou ma première remise acceptée : un
    /// numéro jamais vu qui m'ÉCRIT ensuite est un ajout.
    case peerReceivingDevicesKnown
    /// La clé d'identité d'un appareil de contact dont le numéro de sécurité a
    /// été COMPARÉ par QR sur cet appareil (#12520), par adresse d'appareil. Ne
    /// vaut que pour cette clé : remplacée, la marque part avec elle.
    case verifiedPeerIdentity
    /// Le bail d'une Sender Key de position en direct (#24660, lot 3b-2), sous
    /// la clé de sa ligne `senderKey` : son auteur, son partage, son époque et
    /// l'instant LOCAL où elle s'efface (`E2EELiveLocationSenderKeys`).
    case liveLocationKeyLease
    /// Le plus haut numéro d'époque CONSOMMÉ par cet appareil pour un de ses
    /// partages de position en direct (#24992), sous une clé de ligne tirée au
    /// hasard : il survit à l'effacement d'une clé dont la remise a échoué et à
    /// la relance de l'app, pour qu'un numéro ne serve jamais deux fois.
    case liveLocationEpochMark
}

/// La transaction d'une OUVERTURE : le chiffreur la passe à libsignal comme
/// contexte pour que `saveIdentity`, que libsignal appelle sans dire le sens,
/// sache qu'une clé arrive par RÉCEPTION. Elle lit et écrit dans la transaction
/// qu'elle enveloppe, et dans elle seule.
struct E2EEReceivingTransaction: E2EERecordTransaction {
    let base: any E2EERecordTransaction

    func load(_ kind: E2EERecordKind, _ key: String) throws -> Data? { try base.load(kind, key) }
    func save(_ data: Data, as kind: E2EERecordKind, _ key: String) throws { try base.save(data, as: kind, key) }
    func remove(_ kind: E2EERecordKind, _ key: String) throws { try base.remove(kind, key) }
    func keys(of kind: E2EERecordKind) throws -> [String] { try base.keys(of: kind) }
    func removeAll() throws { try base.removeAll() }
}

/// Une transaction sur les enregistrements : c'est elle que libsignal reçoit
/// comme `StoreContext`, pour que le déchiffrement et l'écriture du nouvel état
/// du ratchet soient UNE écriture (spec § 4.4).
public protocol E2EERecordTransaction: StoreContext {
    func load(_ kind: E2EERecordKind, _ key: String) throws -> Data?
    func save(_ data: Data, as kind: E2EERecordKind, _ key: String) throws
    func remove(_ kind: E2EERecordKind, _ key: String) throws
    func keys(of kind: E2EERecordKind) throws -> [String]
    /// Efface TOUT : un changement de compte ou une identité révoquée ne laisse
    /// ni session, ni pré-clé, ni clair d'un autre régime.
    func removeAll() throws
}

public protocol E2EERecordVaultProviding: Sendable {
    func write<T>(_ body: (any E2EERecordTransaction) throws -> T) throws -> T
    func read<T>(_ body: (any E2EERecordTransaction) throws -> T) throws -> T
    /// Reporte le journal dans la base et le tronque : une ligne retirée ne
    /// survit pas dans une trame du WAL (#13001).
    func compact() throws
}

public extension E2EERecordVaultProviding {
    func compact() throws {}
}

public enum E2EERecordVaultError: Error, Equatable {
    case unsealable(kind: String)
    case foreignContext
}

/// Le scellement d'UNE ligne : AES-256-GCM, la sorte et la clé en données
/// associées. Une ligne recopiée sous une autre clé (un attaquant qui écrit la
/// base sans la clé du trousseau) ne s'ouvre pas.
struct E2EERowSealer: Sendable {
    let key: SymmetricKey

    func seal(_ plaintext: Data, kind: E2EERecordKind, key rowKey: String) throws -> Data {
        guard let combined = try AES.GCM.seal(plaintext, using: key, authenticating: Self.aad(kind, rowKey)).combined else {
            throw E2EERecordVaultError.unsealable(kind: kind.rawValue)
        }
        return combined
    }

    func open(_ sealed: Data, kind: E2EERecordKind, key rowKey: String) throws -> Data {
        do {
            return try AES.GCM.open(AES.GCM.SealedBox(combined: sealed), using: key, authenticating: Self.aad(kind, rowKey))
        } catch {
            throw E2EERecordVaultError.unsealable(kind: kind.rawValue)
        }
    }

    private static func aad(_ kind: E2EERecordKind, _ key: String) -> Data {
        Data("meeshy-e2ee-row:v1:\(kind.rawValue):\(key)".utf8)
    }
}

/// Les enregistrements libsignal dans `e2ee.sqlite` (GRDB, WAL), chaque ligne
/// scellée. La base vit dans le conteneur du groupe d'apps pour que la NSE la
/// partage ; l'exclusion entre processus est le verrou de fichier
/// (`E2EEProcessLock`), que l'appelant tient autour de chaque transaction qui
/// fait avancer un ratchet.
public final class E2EEGRDBRecordVault: E2EERecordVaultProviding {
    private let writer: any DatabaseWriter
    private let sealer: E2EERowSealer

    /// `secure_delete` met à zéro les octets d'une ligne retirée, dans la base
    /// comme dans le journal (#13001) : le connecteur d'écriture est le seul qui
    /// retire.
    public init(writer: any DatabaseWriter, sealingKey: SymmetricKey) throws {
        self.writer = writer
        self.sealer = E2EERowSealer(key: sealingKey)
        try Self.migrator.migrate(writer)
        try writer.writeWithoutTransaction { try $0.execute(sql: "PRAGMA secure_delete = ON") }
    }

    public func compact() throws {
        try writer.writeWithoutTransaction { db in
            guard try String.fetchOne(db, sql: "PRAGMA journal_mode") == "wal" else { return }
            try db.checkpoint(.truncate)
        }
    }

    /// La base partagée de l'app et de la NSE : `E2EE/e2ee.sqlite` du groupe
    /// d'apps, dans un dossier exclu de la sauvegarde (`E2EEVaultLocation`,
    /// IOS-03). La clé de scellement se crée sous le verrou inter-processus :
    /// l'app et la NSE qui démarrent ensemble n'en tirent jamais deux.
    public static func shared(
        appGroup: String = "group.me.meeshy.apps",
        secrets: any E2EESecretStoreProviding,
        lock: any E2EEProcessLockProviding
    ) throws -> E2EEGRDBRecordVault {
        guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else {
            throw CocoaError(.fileNoSuchFile)
        }
        let database = try lock.withLock { try E2EEVaultLocation.preparedDatabase(in: container) }
        var configuration = Configuration()
        configuration.busyMode = .timeout(10)
        // #3707 — le pool s'ouvre désormais à chaque session : sans armement, il
        // prend des verrous SQLite pendant la suspension (0xDEAD10CC).
        DatabaseSuspension.arm(&configuration)
        let pool = try DatabasePool(path: database.path, configuration: configuration)
        let sealingKey = try lock.withLock { try E2EESealingKey.loadOrCreate(in: secrets) }
        return try E2EEGRDBRecordVault(writer: pool, sealingKey: sealingKey)
    }

    private static var migrator: DatabaseMigrator {
        var migrator = DatabaseMigrator()
        migrator.registerMigration("e2ee-records-v1") { db in
            try db.create(table: "record") { table in
                table.column("kind", .text).notNull()
                table.column("key", .text).notNull()
                table.column("sealed", .blob).notNull()
                table.primaryKey(["kind", "key"])
            }
        }
        return migrator
    }

    public func write<T>(_ body: (any E2EERecordTransaction) throws -> T) throws -> T {
        try writer.write { db in try body(GRDBRecordTransaction(db: db, sealer: sealer)) }
    }

    public func read<T>(_ body: (any E2EERecordTransaction) throws -> T) throws -> T {
        try writer.read { db in try body(GRDBRecordTransaction(db: db, sealer: sealer)) }
    }
}

private struct GRDBRecordTransaction: E2EERecordTransaction {
    let db: Database
    let sealer: E2EERowSealer

    func load(_ kind: E2EERecordKind, _ key: String) throws -> Data? {
        let sealed = try Data.fetchOne(db, sql: "SELECT sealed FROM record WHERE kind = ? AND key = ?", arguments: [kind.rawValue, key])
        return try sealed.map { try sealer.open($0, kind: kind, key: key) }
    }

    func save(_ data: Data, as kind: E2EERecordKind, _ key: String) throws {
        try db.execute(
            sql: "INSERT INTO record (kind, key, sealed) VALUES (?, ?, ?) ON CONFLICT(kind, key) DO UPDATE SET sealed = excluded.sealed",
            arguments: [kind.rawValue, key, try sealer.seal(data, kind: kind, key: key)]
        )
    }

    func remove(_ kind: E2EERecordKind, _ key: String) throws {
        try db.execute(sql: "DELETE FROM record WHERE kind = ? AND key = ?", arguments: [kind.rawValue, key])
    }

    func keys(of kind: E2EERecordKind) throws -> [String] {
        try String.fetchAll(db, sql: "SELECT key FROM record WHERE kind = ? ORDER BY key", arguments: [kind.rawValue])
    }

    func removeAll() throws {
        try db.execute(sql: "DELETE FROM record")
    }
}
