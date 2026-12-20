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
    /// Un numéro d'époque qui ne dépasse pas tout numéro déjà consommé pour ce partage (#24992) : le registre d'un
    /// destinataire refuserait la clé (`staleEpoch`), et ses baux évinceraient l'époque que l'émetteur scelle encore.
    case epochAlreadyUsed
    /// Une marque d'époque illisible a été trouvée au coffre (#25003) : aucun numéro ne se tire, pour aucun partage de cet
    /// appareil, jusqu'à ce que tout partage qu'elle pouvait numéroter soit fini (`E2EELiveLocationNumberingHalt`).
    case numberingHalted
    /// Un numéro d'époque au-delà du plafond du partage (`E2EELiveLocationEpochPolicy.maxEpochsPerShare`, #25065).
    case shareExhausted
    /// Le partage a été arrêté sur cet appareil (#25066) : sa pierre tombale refuse tout numéro, même après une relance.
    case shareStopped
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

/// Le plus haut numéro d'époque CONSOMMÉ par cet appareil pour un de ses partages (#24992). Il reste quand la clé de
/// ce numéro est effacée (remise échouée, clé jetée), et il est relu par une nouvelle instance de l'émetteur après une
/// relance : un numéro ne sert jamais deux fois, même si une remise réputée échouée avait en fait abouti.
struct E2EELiveLocationEpochMark: Codable, Equatable, Sendable {
    let conversationId: String
    let userId: String
    let deviceId: UInt32
    let shareId: String
    let epoch: UInt32
    let erasedAfter: Int64

    var author: LiveLocationAuthor {
        LiveLocationAuthor(conversationId: conversationId, userId: userId, deviceId: deviceId)
    }
}

/// Ce qui remplace au coffre la marque d'époque d'un partage ARRÊTÉ (#25066, constat M2 de l'audit de #25002). Effacer
/// la marque à l'arrêt laissait une instance relancée repartir à l'époque 0 et à la `seq` 0 ; la pierre tombale fait
/// refuser tout numéro de ce partage (`shareStopped`) jusqu'à `stoppedUntil`, la fin de la fenêtre plus la durée de garde :
/// au-delà, le partage est fini et l'émetteur ne scelle plus rien pour lui.
struct E2EELiveLocationShareTombstone: Codable, Equatable, Sendable {
    let conversationId: String
    let userId: String
    let deviceId: UInt32
    let shareId: String
    let stoppedUntil: Int64

    var author: LiveLocationAuthor {
        LiveLocationAuthor(conversationId: conversationId, userId: userId, deviceId: deviceId)
    }
}

/// Ce qui remplace au coffre une marque d'époque ILLISIBLE (#25003, constat R6 de l'audit de #24992). Effacer la marque
/// était un repli ouvert : la numérotation repartait des seuls baux, et un numéro déjà consommé pouvait resservir. La
/// marque illisible ne dit ni son auteur ni son partage, donc la numérotation de TOUS les partages de l'appareil s'arrête
/// jusqu'à `haltedUntil` : au-delà, tout partage qui existait quand elle a été trouvée est fini, et ne distribue plus.
struct E2EELiveLocationNumberingHalt: Codable, Equatable, Sendable {
    let haltedUntil: Int64
}

/// LES SENDER KEYS de la position en direct (#24660, lot 3b-2) : libsignal `group_cipher` sur le store de l'appareil
/// (`MeeshySignalProtocolStore`, lignes `senderKey`), sous le verrou inter-processus et dans une transaction.
///
/// Chaque Sender Key, la sienne comme celle d'un autre, porte un BAIL (`liveLocationKeyLease`) : elle s'efface à l'arrêt
/// de son partage et à l'échéance du partage plus la durée de garde. L'émetteur ne garde que l'époque sous laquelle il
/// scelle et la neuve (#25001). Un destinataire garde une époque jusqu'au premier point admis sous une plus récente, et
/// au plus `E2EELiveLocationEpochPolicy.receiverEpochsKept` par partage, borne dure (#25000, #25041). Une clé saisie
/// après son effacement ne lit plus rien de la trajectoire (une fois le journal de la base reporté et tronqué :
/// `E2EERecordVaultProviding.compact`).
///
/// Les numéros d'époque d'un partage de CET appareil ne servent qu'une fois (#24992) : `nextEpoch` rend le numéro au-dessus
/// de tout ce qui a été consommé, `distribution(for:keeping:)` refuse un numéro déjà consommé et le consomme, et la
/// marque (`liveLocationEpochMark`) survit à l'effacement de la clé et à la relance de l'app. Une marque illisible arrête
/// la numérotation (`numberingHalted`) au lieu de s'effacer (#25003). À l'arrêt d'un partage, sa marque devient une
/// pierre tombale (`stop`), qui refuse tout numéro de ce partage (`shareStopped`) jusqu'à son terme (#25066).
///
/// Spécification : libsignal `group_cipher` (`group_encrypt`, `group_decrypt`,
/// `process_sender_key_distribution_message`) ; conception révisée de #24660 (une clé par époque, effacée à l'arrêt).
/// Modèle de menace : appareil volé après la fin d'un partage (les clés sont effacées), serveur qui rejoue ou déclare
/// un autre émetteur (`groupDecrypt` vérifie la signature de l'AUTEUR sous lequel la clé est rangée).
public protocol E2EELiveLocationSenderKeysProviding: Sendable {
    /// Le numéro de la prochaine époque d'un partage de `author` (cet appareil) : au-dessus de tout numéro déjà
    /// consommé ou encore au coffre, même par une instance précédente de l'émetteur. `nil` au-delà du plafond du partage
    /// (`E2EELiveLocationEpochPolicy.maxEpochsPerShare`).
    func nextEpoch(of shareId: String, by author: LiveLocationAuthor) throws -> UInt32?
    /// Crée la Sender Key de cet appareil pour une époque, et rend sa distribution (`SenderKeyDistributionMessage`).
    /// Consomme le numéro de l'époque ; lève `epochAlreadyUsed` s'il ne dépasse pas tout numéro déjà consommé.
    /// `sealing` est l'époque sous laquelle l'émetteur scelle encore (`nil` s'il n'en a pas) : elle n'est jamais évincée,
    /// et toute autre clé de ce partage s'efface dans la même transaction, jamais servie ou jamais plus.
    func distribution(for epoch: E2EELiveLocationEpochKey, keeping sealing: E2EELiveLocationEpochKey?) throws -> Data
    /// Scelle un point rempli sous la Sender Key de cet appareil : un `SenderKeyMessage` sérialisé.
    func seal(_ padded: Data, under distributionId: String) throws -> Data
    /// Range la distribution d'une clé ADMISE par le registre, sous son auteur, dans la transaction de l'ouverture.
    func process(_ key: E2EELiveLocationKey, in transaction: any E2EERecordTransaction) throws
    /// Ouvre un point scellé sous la Sender Key de `author`.
    func open(_ sealed: Data, from author: LiveLocationAuthor) throws -> Data
    /// Efface les Sender Keys d'un partage de `author`. Sa marque d'époque reste : seul `stop` la remplace, et la purge
    /// l'efface à son terme (#25066).
    func forget(shareId: String, of author: LiveLocationAuthor) throws
    /// Efface UNE Sender Key de `author` et son bail : une clé dont la remise a échoué, ou qui ne sert plus. Son numéro
    /// d'époque reste consommé.
    func forget(distributionId: String, of author: LiveLocationAuthor) throws
    /// Efface les Sender Keys d'un partage de `author` d'époque inférieure à `epoch` : un point admis sous `epoch` dit que
    /// l'auteur ne scelle plus sous elles (#25000).
    func forget(shareId: String, of author: LiveLocationAuthor, before epoch: UInt32) throws
    /// Efface, dans une transaction déjà ouverte, les Sender Keys d'un partage de `author`.
    func forget(shareId: String, of author: LiveLocationAuthor, in transaction: any E2EERecordTransaction) throws
    /// Arrête un partage de CET appareil (#25066) : efface ses Sender Keys et remplace sa marque d'époque par une pierre
    /// tombale, dans une même transaction. Jusqu'à `window.expiresAt + keyRetentionMs`, `nextEpoch` et `distribution`
    /// lèvent `shareStopped` pour ce partage, même sous une instance relancée. Rejouable.
    func stop(shareId: String, of author: LiveLocationAuthor, window: E2EELiveLocationWindow) throws
    /// Efface les Sender Keys dont le partage est fini depuis plus que la durée de garde.
    func purgeExpired() throws
}

public final class E2EELiveLocationSenderKeys: E2EELiveLocationSenderKeysProviding {
    /// Les époques d'un partage reçu gardées au plus, comme le registre (`LiveLocationKeyLedger.Limits.epochsPerShare`).
    public static let epochsKept = E2EELiveLocationEpochPolicy.receiverEpochsKept
    /// La durée d'un arrêt de la numérotation : la plus longue fenêtre d'un partage, plus la tolérance d'horloge.
    static let numberingHaltMs = E2EELiveLocationContract.maxWindowMs + E2EELiveLocationContract.clockToleranceMs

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

    public func nextEpoch(of shareId: String, by author: LiveLocationAuthor) throws -> UInt32? {
        let at = milliseconds()
        try ensureNumbering(at: at)
        return try underLock { (transaction: any E2EERecordTransaction) throws -> UInt32? in
            try Self.ensureOpen(shareId, of: author, at: at, in: transaction)
            guard let highest = try Self.highestEpoch(of: shareId, by: author, at: at, in: transaction) else { return 0 }
            return highest < E2EELiveLocationEpochPolicy.maxEpochsPerShare - 1 ? highest + 1 : nil
        }
    }

    public func distribution(for epoch: E2EELiveLocationEpochKey, keeping sealing: E2EELiveLocationEpochKey?) throws -> Data {
        let uuid = try Self.uuid(epoch.distributionId)
        let ours = try local.protocolAddress()
        let lease = E2EELiveLocationKeyLease(
            conversationId: epoch.conversationId, userId: local.userId, deviceId: local.deviceId,
            distributionId: epoch.distributionId, shareId: epoch.shareId, epoch: epoch.epoch,
            erasedAfter: epoch.window.expiresAt + E2EELiveLocationContract.keyRetentionMs
        )
        let keptRow: String? = try sealing.map { kept in
            let keptUUID = try Self.uuid(kept.distributionId)
            return MeeshySignalProtocolStore.senderKeyRow(userId: local.userId, deviceId: local.deviceId, distributionId: keptUUID)
        }
        let at = milliseconds()
        try ensureNumbering(at: at)
        return try underLock { transaction in
            try Self.consume(lease, at: at, in: transaction)
            let message = try SenderKeyDistributionMessage(from: ours, distributionId: uuid, store: store, context: transaction)
            try Self.keepOwn(lease, uuid: uuid, sealing: keptRow, at: at, in: transaction)
            return message.serialize()
        }
    }

    /// Relève l'arrêt de la numérotation dans sa PROPRE transaction : une marque illisible y devient un arrêt écrit, que
    /// la transaction de la distribution, qui lèvera, n'annule pas. Sans elle, l'horizon de l'arrêt glisserait à chaque
    /// tentative.
    private func ensureNumbering(at now: Int64) throws {
        let halted = try underLock { transaction in try Self.isHalted(at: now, in: transaction) }
        if halted { throw E2EELiveLocationSenderKeyError.numberingHalted }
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
        try Self.keepReceived(lease, uuid: uuid, at: milliseconds(), in: transaction)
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

    public func stop(shareId: String, of author: LiveLocationAuthor, window: E2EELiveLocationWindow) throws {
        let at = milliseconds()
        let tombstone = E2EELiveLocationShareTombstone(
            conversationId: author.conversationId, userId: author.userId, deviceId: author.deviceId, shareId: shareId,
            stoppedUntil: window.expiresAt + E2EELiveLocationContract.keyRetentionMs
        )
        try underLock { (transaction: any E2EERecordTransaction) throws -> Void in
            try forget(shareId: shareId, of: author, in: transaction)
            try Self.bury(tombstone, at: at, in: transaction)
        }
    }

    public func forget(distributionId: String, of author: LiveLocationAuthor) throws {
        let uuid = try Self.uuid(distributionId)
        let row = MeeshySignalProtocolStore.senderKeyRow(userId: author.userId, deviceId: author.deviceId, distributionId: uuid)
        try underLock { transaction in try Self.erase(row, in: transaction) }
    }

    public func forget(shareId: String, of author: LiveLocationAuthor, before epoch: UInt32) throws {
        try underLock { (transaction: any E2EERecordTransaction) throws -> Void in
            for (row, lease) in try Self.leases(in: transaction)
            where lease.author == author && lease.shareId == shareId && lease.epoch < epoch {
                try Self.erase(row, in: transaction)
            }
        }
    }

    public func purgeExpired() throws {
        let at = milliseconds()
        try underLock { transaction in try Self.purge(at: at, in: transaction) }
    }

    // MARK: - Les baux

    /// Range le bail d'une clé de CET appareil, et n'en garde avec lui que la clé sous laquelle il scelle encore (#25001) :
    /// les autres de ce partage sont des clés jamais servies (remise ratée dont l'effacement a échoué, clé suivante jetée)
    /// ou qui ne scelleront plus. L'effacement ne dépend donc plus du succès d'un `forget` antérieur.
    private static func keepOwn(
        _ lease: E2EELiveLocationKeyLease, uuid: UUID, sealing keptRow: String?, at now: Int64, in transaction: any E2EERecordTransaction
    ) throws {
        let row = MeeshySignalProtocolStore.senderKeyRow(userId: lease.userId, deviceId: lease.deviceId, distributionId: uuid)
        try transaction.save(try JSONEncoder().encode(lease), as: .liveLocationKeyLease, row)
        for (sibling, _) in try siblings(of: lease, row: row, in: transaction) where sibling != keptRow {
            try erase(sibling, in: transaction)
        }
        try purge(at: now, in: transaction)
    }

    /// Range le bail d'une clé REÇUE et efface ce qui a expiré. Un partage ne garde jamais plus de `epochsKept` clés, quel
    /// que soit l'ordre d'arrivée des époques (#25041) : au-delà, la plus ancienne reste et celles du milieu partent
    /// (#25000), ou, quand la clé neuve arrive sous toutes les gardées, les plus basses des gardées. Le premier point admis
    /// sous une plus récente efface les anciennes (`forget(shareId:of:before:)`). Le bail qu'il vient d'écrire n'est
    /// jamais évincé ici (#24992).
    private static func keepReceived(_ lease: E2EELiveLocationKeyLease, uuid: UUID, at now: Int64, in transaction: any E2EERecordTransaction) throws {
        let row = MeeshySignalProtocolStore.senderKeyRow(userId: lease.userId, deviceId: lease.deviceId, distributionId: uuid)
        try transaction.save(try JSONEncoder().encode(lease), as: .liveLocationKeyLease, row)
        let kept = try siblings(of: lease, row: row, in: transaction).sorted { $0.lease.epoch < $1.lease.epoch }
        let arrivingFirst = kept.first.map { lease.epoch <= $0.lease.epoch } ?? true
        let evicted = E2EELiveLocationEpochPolicy.evictedOnArrival(kept, arrivingFirst: arrivingFirst, room: max(epochsKept - 1, 0))
        for (sibling, _) in evicted {
            try erase(sibling, in: transaction)
        }
        try purge(at: now, in: transaction)
    }

    private static func siblings(
        of lease: E2EELiveLocationKeyLease, row: String, in transaction: any E2EERecordTransaction
    ) throws -> [(row: String, lease: E2EELiveLocationKeyLease)] {
        try leases(in: transaction).filter { $0.row != row && $0.lease.author == lease.author && $0.lease.shareId == lease.shareId }
    }

    private static func purge(at now: Int64, in transaction: any E2EERecordTransaction) throws {
        for (row, lease) in try leases(in: transaction) where now > lease.erasedAfter {
            try erase(row, in: transaction)
        }
        for entry in try markRecords(at: now, in: transaction) where entry.record.isOver(at: now) {
            try transaction.remove(.liveLocationEpochMark, entry.row)
        }
    }

    // MARK: - Les numéros d'époque

    /// Le plus haut numéro consommé pour un partage de `author` : sa marque, ou un bail antérieur à la marque.
    private static func highestEpoch(
        of shareId: String, by author: LiveLocationAuthor, at now: Int64, in transaction: any E2EERecordTransaction
    ) throws -> UInt32? {
        let leased = try leases(in: transaction)
            .filter { $0.lease.author == author && $0.lease.shareId == shareId }
            .map { $0.lease.epoch }
        let marked = try marks(at: now, in: transaction)
            .filter { $0.mark.author == author && $0.mark.shareId == shareId }
            .map { $0.mark.epoch }
        return (leased + marked).max()
    }

    /// Refuse un numéro déjà consommé, puis le consomme : une seule marque par partage, réécrite à chaque numéro.
    private static func consume(_ lease: E2EELiveLocationKeyLease, at now: Int64, in transaction: any E2EERecordTransaction) throws {
        try ensureNumbering(at: now, in: transaction)
        try ensureOpen(lease.shareId, of: lease.author, at: now, in: transaction)
        guard lease.epoch < E2EELiveLocationEpochPolicy.maxEpochsPerShare else { throw E2EELiveLocationSenderKeyError.shareExhausted }
        let highest = try highestEpoch(of: lease.shareId, by: lease.author, at: now, in: transaction)
        if let highest, lease.epoch <= highest { throw E2EELiveLocationSenderKeyError.epochAlreadyUsed }
        let existing = try marks(at: now, in: transaction).filter { $0.mark.author == lease.author && $0.mark.shareId == lease.shareId }
        for (stale, _) in existing.dropFirst() {
            try transaction.remove(.liveLocationEpochMark, stale)
        }
        let mark = E2EELiveLocationEpochMark(
            conversationId: lease.conversationId, userId: lease.userId, deviceId: lease.deviceId,
            shareId: lease.shareId, epoch: lease.epoch, erasedAfter: lease.erasedAfter
        )
        let row = existing.first?.row ?? UUID().uuidString.lowercased()
        try transaction.save(try JSONEncoder().encode(mark), as: .liveLocationEpochMark, row)
    }

    /// Remplace la marque d'un partage par sa pierre tombale, à sa place : une seule ligne par partage, dont le terme ne
    /// recule jamais.
    private static func bury(_ tombstone: E2EELiveLocationShareTombstone, at now: Int64, in transaction: any E2EERecordTransaction) throws {
        let existing = try markRecords(at: now, in: transaction).filter { $0.record.concerns(tombstone.shareId, of: tombstone.author) }
        let until = existing.reduce(tombstone.stoppedUntil) { latest, entry in
            guard case .stopped(let buried) = entry.record else { return latest }
            return max(latest, buried.stoppedUntil)
        }
        for (stale, _) in existing.dropFirst() {
            try transaction.remove(.liveLocationEpochMark, stale)
        }
        let kept = E2EELiveLocationShareTombstone(
            conversationId: tombstone.conversationId, userId: tombstone.userId, deviceId: tombstone.deviceId,
            shareId: tombstone.shareId, stoppedUntil: until
        )
        let row = existing.first?.row ?? UUID().uuidString.lowercased()
        try transaction.save(try JSONEncoder().encode(kept), as: .liveLocationEpochMark, row)
    }

    /// Lève `shareStopped` tant que la pierre tombale du partage tient.
    private static func ensureOpen(_ shareId: String, of author: LiveLocationAuthor, at now: Int64, in transaction: any E2EERecordTransaction) throws {
        let stopped = try markRecords(at: now, in: transaction).contains { entry in
            guard case .stopped(let tombstone) = entry.record, tombstone.author == author, tombstone.shareId == shareId else { return false }
            return now <= tombstone.stoppedUntil
        }
        if stopped { throw E2EELiveLocationSenderKeyError.shareStopped }
    }

    /// Lève `numberingHalted` tant qu'un arrêt de la numérotation court.
    private static func ensureNumbering(at now: Int64, in transaction: any E2EERecordTransaction) throws {
        if try isHalted(at: now, in: transaction) { throw E2EELiveLocationSenderKeyError.numberingHalted }
    }

    private static func isHalted(at now: Int64, in transaction: any E2EERecordTransaction) throws -> Bool {
        try markRecords(at: now, in: transaction).contains { entry in
            guard case .halt(let halt) = entry.record else { return false }
            return now <= halt.haltedUntil
        }
    }

    private static func marks(at now: Int64, in transaction: any E2EERecordTransaction) throws -> [(row: String, mark: E2EELiveLocationEpochMark)] {
        try markRecords(at: now, in: transaction).compactMap { entry -> (row: String, mark: E2EELiveLocationEpochMark)? in
            guard case .mark(let mark) = entry.record else { return nil }
            return (entry.row, mark)
        }
    }

    /// Les lignes `liveLocationEpochMark` : des marques, des pierres tombales et des arrêts de la numérotation. Une ligne
    /// illisible devient un arrêt, réécrit à sa place : jamais effacée, elle ne laisse aucun numéro resservir (#25003).
    private static func markRecords(
        at now: Int64, in transaction: any E2EERecordTransaction
    ) throws -> [(row: String, record: E2EELiveLocationMarkRecord)] {
        var records: [(row: String, record: E2EELiveLocationMarkRecord)] = []
        for row in try transaction.keys(of: .liveLocationEpochMark) {
            guard let data = try transaction.load(.liveLocationEpochMark, row) else { continue }
            if let record = E2EELiveLocationMarkRecord(decoding: data) {
                records.append((row, record))
                continue
            }
            let halt = E2EELiveLocationNumberingHalt(haltedUntil: now + numberingHaltMs)
            try transaction.save(try JSONEncoder().encode(halt), as: .liveLocationEpochMark, row)
            records.append((row, .halt(halt)))
        }
        return records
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

/// Une ligne `liveLocationEpochMark` lisible : une marque d'époque, une pierre tombale ou un arrêt de la numérotation.
/// Les trois formes sont disjointes : une marque a `epoch` et `erasedAfter`, une pierre `stoppedUntil`, un arrêt
/// `haltedUntil` seul. Une version antérieure à #25066 lit une pierre comme une ligne illisible, donc comme un arrêt de
/// la numérotation : le repli reste fermé.
enum E2EELiveLocationMarkRecord: Equatable, Sendable {
    case mark(E2EELiveLocationEpochMark)
    case stopped(E2EELiveLocationShareTombstone)
    case halt(E2EELiveLocationNumberingHalt)

    init?(decoding data: Data) {
        if let mark = try? JSONDecoder().decode(E2EELiveLocationEpochMark.self, from: data) {
            self = .mark(mark)
        } else if let tombstone = try? JSONDecoder().decode(E2EELiveLocationShareTombstone.self, from: data) {
            self = .stopped(tombstone)
        } else if let halt = try? JSONDecoder().decode(E2EELiveLocationNumberingHalt.self, from: data) {
            self = .halt(halt)
        } else {
            return nil
        }
    }

    func isOver(at now: Int64) -> Bool {
        switch self {
        case .mark(let mark): now > mark.erasedAfter
        case .stopped(let tombstone): now > tombstone.stoppedUntil
        case .halt(let halt): now > halt.haltedUntil
        }
    }

    /// La marque ou la pierre d'un partage de `author` ; jamais un arrêt de la numérotation, qui ne dit ni l'un ni l'autre.
    func concerns(_ shareId: String, of author: LiveLocationAuthor) -> Bool {
        switch self {
        case .mark(let mark): mark.author == author && mark.shareId == shareId
        case .stopped(let tombstone): tombstone.author == author && tombstone.shareId == shareId
        case .halt: false
        }
    }
}
