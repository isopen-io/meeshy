import Foundation
import LibSignalClient

/// Une époque d'un partage, vue de l'appareil qui la DISTRIBUE : de quoi écrire sa clé et dater son effacement.
public struct E2EELiveLocationEpochKey: Equatable, Sendable {
    public let conversationId: String
    public let shareId: String
    /// UUID v4 en minuscules, comme sur le fil.
    public let distributionId: String
    public let epoch: UInt32
    public let window: E2EELiveLocationWindow

    public init(conversationId: String, shareId: String, distributionId: String, epoch: UInt32, window: E2EELiveLocationWindow) {
        self.conversationId = conversationId
        self.shareId = shareId
        self.distributionId = distributionId
        self.epoch = epoch
        self.window = window
    }
}

public enum E2EELiveLocationSenderKeyError: Error, Equatable {
    /// Un `distributionId` qui n'est pas un UUID v4 en minuscules.
    case invalidDistributionId
}

/// Ce qu'une Sender Key de position en direct laisse au coffre À CÔTÉ de sa ligne `senderKey` : son auteur, son
/// partage, son époque, et l'instant LOCAL où elle s'efface (fin du partage plus la durée de garde d'une clé).
struct E2EELiveLocationKeyLease: Codable, Equatable, Sendable {
    let conversationId: String
    let userId: String
    let deviceId: UInt32
    let distributionId: String
    let shareId: String
    let epoch: UInt32
    let erasedAfter: Int64

    var author: LiveLocationAuthor {
        LiveLocationAuthor(conversationId: conversationId, userId: userId, deviceId: deviceId)
    }
}

/// LES SENDER KEYS de la position en direct (#24660, lot 3b-2) : libsignal `group_cipher` sur le store de l'appareil
/// (`MeeshySignalProtocolStore`, lignes `senderKey`), sous le verrou inter-processus et dans une transaction.
///
/// Chaque Sender Key, la sienne comme celle d'un autre, porte un BAIL (`liveLocationKeyLease`) : elle s'efface à l'arrêt
/// de son partage, quand deux époques plus récentes du même partage existent, et à l'échéance du partage plus la durée
/// de garde. Une clé saisie après son effacement ne lit plus rien de la trajectoire.
///
/// Spécification : libsignal `group_cipher` (`group_encrypt`, `group_decrypt`,
/// `process_sender_key_distribution_message`) ; conception révisée de #24660 (une clé par époque, effacée à l'arrêt).
/// Modèle de menace : appareil volé après la fin d'un partage (les clés sont effacées), serveur qui rejoue ou déclare
/// un autre émetteur (`groupDecrypt` vérifie la signature de l'AUTEUR sous lequel la clé est rangée).
public protocol E2EELiveLocationSenderKeysProviding: Sendable {
    /// Crée la Sender Key de cet appareil pour une époque, et rend sa distribution (`SenderKeyDistributionMessage`).
    func distribution(for epoch: E2EELiveLocationEpochKey) throws -> Data
    /// Scelle un point rempli sous la Sender Key de cet appareil : un `SenderKeyMessage` sérialisé.
    func seal(_ padded: Data, under distributionId: String) throws -> Data
    /// Range la distribution d'une clé ADMISE par le registre, sous son auteur, dans la transaction de l'ouverture.
    func process(_ key: E2EELiveLocationKey, in transaction: any E2EERecordTransaction) throws
    /// Ouvre un point scellé sous la Sender Key de `author`.
    func open(_ sealed: Data, from author: LiveLocationAuthor) throws -> Data
    /// Efface les Sender Keys d'un partage de `author`.
    func forget(shareId: String, of author: LiveLocationAuthor) throws
    /// Efface, dans une transaction déjà ouverte, les Sender Keys d'un partage de `author`.
    func forget(shareId: String, of author: LiveLocationAuthor, in transaction: any E2EERecordTransaction) throws
    /// Efface les Sender Keys dont le partage est fini depuis plus que la durée de garde.
    func purgeExpired() throws
}

public final class E2EELiveLocationSenderKeys: E2EELiveLocationSenderKeysProviding {
    /// Les époques gardées par partage, comme le registre (`LiveLocationKeyLedger.Limits.epochsPerShare`).
    public static let epochsKept = 2

    private let local: E2EEDeviceAddress
    private let store: MeeshySignalProtocolStore
    private let vault: any E2EERecordVaultProviding
    private let lock: any E2EEProcessLockProviding
    private let now: @Sendable () -> Date

    public init(
        local: E2EEDeviceAddress,
        store: MeeshySignalProtocolStore,
        vault: any E2EERecordVaultProviding,
        lock: any E2EEProcessLockProviding,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.local = local
        self.store = store
        self.vault = vault
        self.lock = lock
        self.now = now
    }

    private func underLock<T>(_ body: (any E2EERecordTransaction) throws -> T) throws -> T {
        try lock.withLock { try vault.write(body) }
    }

    private func milliseconds() -> Int64 {
        Int64((now().timeIntervalSince1970 * 1000).rounded())
    }

    public func distribution(for epoch: E2EELiveLocationEpochKey) throws -> Data {
        let uuid = try Self.uuid(epoch.distributionId)
        let ours = try local.protocolAddress()
        let lease = E2EELiveLocationKeyLease(
            conversationId: epoch.conversationId, userId: local.userId, deviceId: local.deviceId,
            distributionId: epoch.distributionId, shareId: epoch.shareId, epoch: epoch.epoch,
            erasedAfter: epoch.window.expiresAt + E2EELiveLocationContract.keyRetentionMs
        )
        let at = milliseconds()
        return try underLock { transaction in
            let message = try SenderKeyDistributionMessage(from: ours, distributionId: uuid, store: store, context: transaction)
            try Self.keep(lease, uuid: uuid, at: at, in: transaction)
            return message.serialize()
        }
    }

    public func seal(_ padded: Data, under distributionId: String) throws -> Data {
        let uuid = try Self.uuid(distributionId)
        let ours = try local.protocolAddress()
        return try underLock { transaction in
            try groupEncrypt(padded, from: ours, distributionId: uuid, store: store, context: transaction).serialize()
        }
    }

    public func process(_ key: E2EELiveLocationKey, in transaction: any E2EERecordTransaction) throws {
        let uuid = try Self.uuid(key.distributionId)
        guard let bytes = Data(base64Encoded: key.distribution) else { throw E2EELiveLocationError.outsideContract }
        let message = try SenderKeyDistributionMessage(bytes: bytes)
        let author = try E2EEDeviceAddress(userId: key.header.authorUserId, deviceId: key.header.authorDeviceId).protocolAddress()
        try processSenderKeyDistributionMessage(message, from: author, store: store, context: transaction)
        let lease = E2EELiveLocationKeyLease(
            conversationId: key.header.conversationId, userId: key.header.authorUserId, deviceId: key.header.authorDeviceId,
            distributionId: key.distributionId, shareId: key.shareId, epoch: key.epoch,
            erasedAfter: key.window.expiresAt + E2EELiveLocationContract.keyRetentionMs
        )
        try Self.keep(lease, uuid: uuid, at: milliseconds(), in: transaction)
    }

    public func open(_ sealed: Data, from author: LiveLocationAuthor) throws -> Data {
        let sender = try E2EEDeviceAddress(userId: author.userId, deviceId: author.deviceId).protocolAddress()
        return try underLock { transaction in
            try groupDecrypt(sealed, from: sender, store: store, context: transaction)
        }
    }

    public func forget(shareId: String, of author: LiveLocationAuthor) throws {
        try underLock { transaction in try forget(shareId: shareId, of: author, in: transaction) }
    }

    public func forget(shareId: String, of author: LiveLocationAuthor, in transaction: any E2EERecordTransaction) throws {
        for (row, lease) in try Self.leases(in: transaction) where lease.author == author && lease.shareId == shareId {
            try Self.erase(row, in: transaction)
        }
    }

    public func purgeExpired() throws {
        let at = milliseconds()
        try underLock { transaction in try Self.purge(at: at, in: transaction) }
    }

    // MARK: - Les baux

    /// Range le bail, garde les `epochsKept` époques les plus récentes du partage, et efface ce qui a expiré.
    private static func keep(_ lease: E2EELiveLocationKeyLease, uuid: UUID, at now: Int64, in transaction: any E2EERecordTransaction) throws {
        let row = MeeshySignalProtocolStore.senderKeyRow(userId: lease.userId, deviceId: lease.deviceId, distributionId: uuid)
        try transaction.save(try JSONEncoder().encode(lease), as: .liveLocationKeyLease, row)
        let siblings = try leases(in: transaction)
            .filter { $0.lease.author == lease.author && $0.lease.shareId == lease.shareId }
            .sorted { $0.lease.epoch > $1.lease.epoch }
        for (sibling, _) in siblings.dropFirst(epochsKept) {
            try erase(sibling, in: transaction)
        }
        try purge(at: now, in: transaction)
    }

    private static func purge(at now: Int64, in transaction: any E2EERecordTransaction) throws {
        for (row, lease) in try leases(in: transaction) where now > lease.erasedAfter {
            try erase(row, in: transaction)
        }
    }

    /// Un bail illisible s'efface avec sa clé : une clé sans bail lisible ne s'effacerait jamais.
    private static func leases(in transaction: any E2EERecordTransaction) throws -> [(row: String, lease: E2EELiveLocationKeyLease)] {
        var leases: [(row: String, lease: E2EELiveLocationKeyLease)] = []
        for row in try transaction.keys(of: .liveLocationKeyLease) {
            guard let data = try transaction.load(.liveLocationKeyLease, row) else { continue }
            guard let lease = try? JSONDecoder().decode(E2EELiveLocationKeyLease.self, from: data) else {
                try erase(row, in: transaction)
                continue
            }
            leases.append((row, lease))
        }
        return leases
    }

    private static func erase(_ row: String, in transaction: any E2EERecordTransaction) throws {
        try transaction.remove(.senderKey, row)
        try transaction.remove(.liveLocationKeyLease, row)
    }

    static func uuid(_ distributionId: String) throws -> UUID {
        guard E2EELiveLocationContract.isDistributionId(distributionId), let uuid = UUID(uuidString: distributionId) else {
            throw E2EELiveLocationSenderKeyError.invalidDistributionId
        }
        return uuid
    }
}
