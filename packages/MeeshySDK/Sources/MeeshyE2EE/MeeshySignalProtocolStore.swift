import Foundation
import LibSignalClient

/// Les six stores libsignal (identité, pré-clés EC, pré-clés signées, pré-clés
/// Kyber, sessions, sender keys) sur les enregistrements scellés de
/// `E2EERecordVaultProviding` (spec § 4.4). Chaque méthode écrit dans la
/// transaction que libsignal lui passe comme contexte : un déchiffrement et le
/// nouvel état du ratchet partent ensemble ou pas du tout.
///
/// Confiance : TOFU avec alerte (spec § 4.1 et § 7.3). Une identité inconnue
/// est acceptée ; une identité qui change est enregistrée, `saveIdentity` rend
/// `.replacedExisting` et l'envoi continue (politique Signal par défaut). Le
/// changement ne meurt plus dans libsignal : la clé REMPLACÉE d'un appareil
/// connu d'un contact, et un appareil AJOUTÉ chez un contact aux appareils
/// connus, laissent une trace datée dans la transaction même (#13196, #24342,
/// `E2EEPeerIdentityChange`), que le fil dit jusqu'à ce qu'elle soit lue. Le
/// numéro de sécurité de chaque appareil d'un contact se compare par QR
/// (`E2EESafetyNumbers`, #12520), et la marque « vérifié » d'une clé remplacée
/// s'efface ici même. Le refus strict reste à venir.
public final class MeeshySignalProtocolStore: IdentityKeyStore, PreKeyStore, SignedPreKeyStore, KyberPreKeyStore,
    SessionStore, SenderKeyStore, Sendable
{
    private let identity: E2EELocalIdentity
    private let ownUserId: String?
    private let now: @Sendable () -> Date

    /// `ownUserId` : le compte de CET appareil. Avec lui, un envoi vers un de mes
    /// autres appareils n'est permis que sous la clé que j'ai épinglée (spec
    /// § 3.5, #12976), et mes appareils ne laissent aucune trace de contact.
    /// `now` : l'heure LOCALE qui date un changement chez un contact.
    public init(identity: E2EELocalIdentity, ownUserId: String? = nil, now: @escaping @Sendable () -> Date = { Date() }) {
        self.identity = identity
        self.ownUserId = ownUserId
        self.now = now
    }

    private func transaction(_ context: StoreContext) throws -> any E2EERecordTransaction {
        guard let transaction = context as? any E2EERecordTransaction else { throw E2EERecordVaultError.foreignContext }
        return transaction
    }

    private static func key(_ address: ProtocolAddress) -> String { "\(address.name).\(address.deviceId)" }

    // MARK: - IdentityKeyStore

    public func identityKeyPair(context: StoreContext) throws -> IdentityKeyPair { identity.keyPair }

    public func localRegistrationId(context: StoreContext) throws -> UInt32 { identity.registrationId }

    /// Range la clé, et DIT ce qui change chez un contact, dans la même
    /// transaction : le remplacement et sa trace partent ensemble ou pas du tout,
    /// en réception (`signalDecryptPreKey`) comme à l'envoi (`processPreKeyBundle`).
    public func saveIdentity(_ identity: IdentityKey, for address: ProtocolAddress, context: StoreContext) throws -> IdentityChange {
        let records = try transaction(context)
        let serialized = identity.serialize()
        let previous = try E2EEPeerIdentityRecords.knownIdentity(of: address.name, deviceId: address.deviceId, in: records)
        try records.save(serialized, as: .remoteIdentity, Self.key(address))
        guard previous != serialized else { return .newOrUnchanged }
        let path: E2EEPeerIdentityRecords.Path = context is E2EEReceivingTransaction ? .receiving : .sending
        if let change = try contactChange(replacing: previous, for: address, on: path, in: records) {
            try E2EEPeerIdentityRecords.note(change, userId: address.name, deviceId: address.deviceId, at: now(), in: records)
            // #12520 — la marque « vérifié » ne valait que pour la clé remplacée :
            // elle part dans la transaction qui range la nouvelle.
            if change == .keyReplaced {
                try E2EEPeerVerificationRecords.clear(of: address.name, deviceId: address.deviceId, in: records)
            }
        }
        return previous == nil ? .newOrUnchanged : .replacedExisting
    }

    /// Ce qu'une clé neuve dit d'un CONTACT : remplacée sous un numéro connu
    /// (#13196), ou un appareil ajouté à ceux qu'on lui connaissait (#24342).
    /// Mes propres appareils n'en disent rien : ils passent par l'épingle (spec
    /// § 3.5). Tant que les appareils d'un contact ne sont pas connus sur le
    /// chemin par lequel la clé arrive (`E2EEReceivingTransaction` dit la
    /// réception ; sinon c'est un envoi), ils s'y apprennent sans rien signaler.
    /// La clé connue se cherche sans tenir compte de la casse du compte :
    /// `BOB.1` n'est pas un autre appareil que `bob.1`.
    private func contactChange(
        replacing previous: Data?, for address: ProtocolAddress, on path: E2EEPeerIdentityRecords.Path,
        in records: any E2EERecordTransaction
    ) throws -> E2EEPeerIdentityChange.Kind? {
        if let ownUserId, E2EEAccountId.same(address.name, ownUserId) { return nil }
        guard previous == nil else { return .keyReplaced }
        return try E2EEPeerIdentityRecords.devicesAreKnown(of: address.name, on: path, in: records) ? .deviceAdded : nil
    }

    /// TOFU avec alerte pour un contact, dans les deux sens : un changement
    /// d'identité ne bloque ni l'envoi ni la réception, `saveIdentity` en laisse
    /// la trace. Le mode strict (numéro de sécurité vérifié, #12520) se
    /// branchera ici (spec § 4.1).
    ///
    /// Un ENVOI vers un de MES appareils n'est permis que sous la clé épinglée à
    /// son approbation, vérifiée dans la transaction même de libsignal
    /// (`processPreKeyBundle`, `signalEncrypt`) : un serveur qui remplace la
    /// session entre le tri du scelleur et le chiffrement ne reçoit rien.
    public func isTrustedIdentity(_ identity: IdentityKey, for address: ProtocolAddress, direction: Direction, context: StoreContext) throws -> Bool {
        let records = try transaction(context)
        guard direction == .sending, let ownUserId, E2EEAccountId.same(address.name, ownUserId) else { return true }
        return try E2EEOwnDeviceApprovals.pinned(address.deviceId, in: records) == identity.serialize()
    }

    public func identity(for address: ProtocolAddress, context: StoreContext) throws -> IdentityKey? {
        try transaction(context).load(.remoteIdentity, Self.key(address)).map { try IdentityKey(bytes: $0) }
    }

    // MARK: - PreKeyStore

    public func loadPreKey(id: UInt32, context: StoreContext) throws -> PreKeyRecord {
        guard let raw = try transaction(context).load(.preKey, String(id)) else {
            throw SignalError.invalidKeyIdentifier("no prekey with this identifier")
        }
        return try PreKeyRecord(bytes: raw)
    }

    public func storePreKey(_ record: PreKeyRecord, id: UInt32, context: StoreContext) throws {
        try transaction(context).save(record.serialize(), as: .preKey, String(id))
    }

    public func removePreKey(id: UInt32, context: StoreContext) throws {
        try transaction(context).remove(.preKey, String(id))
    }

    // MARK: - SignedPreKeyStore

    public func loadSignedPreKey(id: UInt32, context: StoreContext) throws -> SignedPreKeyRecord {
        guard let raw = try transaction(context).load(.signedPreKey, String(id)) else {
            throw SignalError.invalidKeyIdentifier("no signed prekey with this identifier")
        }
        return try SignedPreKeyRecord(bytes: raw)
    }

    public func storeSignedPreKey(_ record: SignedPreKeyRecord, id: UInt32, context: StoreContext) throws {
        try transaction(context).save(record.serialize(), as: .signedPreKey, String(id))
    }

    // MARK: - KyberPreKeyStore

    public func loadKyberPreKey(id: UInt32, context: StoreContext) throws -> KyberPreKeyRecord {
        guard let raw = try transaction(context).load(.kyberPreKey, String(id)) else {
            throw SignalError.invalidKeyIdentifier("no kyber prekey with this identifier")
        }
        return try KyberPreKeyRecord(bytes: raw)
    }

    public func storeKyberPreKey(_ record: KyberPreKeyRecord, id: UInt32, context: StoreContext) throws {
        try transaction(context).save(record.serialize(), as: .kyberPreKey, String(id))
    }

    /// La pré-clé Kyber de DERNIER RECOURS se réutilise, mais jamais avec la même
    /// clé de base (rejeu d'un `PreKeySignalMessage`) ; une pré-clé Kyber UNIQUE
    /// s'efface à son premier usage (PQXDH § 2.4).
    public func markKyberPreKeyUsed(id: UInt32, signedPreKeyId: UInt32, baseKey: PublicKey, context: StoreContext) throws {
        let records = try transaction(context)
        let seen = "\(id).\(signedPreKeyId).\(baseKey.serialize().base64EncodedString())"
        if try records.load(.kyberBaseKeySeen, seen) != nil { throw SignalError.invalidMessage("reused base key") }
        try records.save(Data([1]), as: .kyberBaseKeySeen, seen)
        if try records.load(.kyberLastResortMarker, String(id)) == nil {
            try records.remove(.kyberPreKey, String(id))
        }
    }

    /// Déclare une pré-clé Kyber comme de dernier recours : elle survit à son usage.
    public func markKyberPreKeyLastResort(id: UInt32, context: StoreContext) throws {
        try transaction(context).save(Data([1]), as: .kyberLastResortMarker, String(id))
    }

    // MARK: - SessionStore

    public func loadSession(for address: ProtocolAddress, context: StoreContext) throws -> SessionRecord? {
        try transaction(context).load(.session, Self.key(address)).map { try SessionRecord(bytes: $0) }
    }

    public func loadExistingSessions(for addresses: [ProtocolAddress], context: StoreContext) throws -> [SessionRecord] {
        try addresses.map { address in
            guard let session = try loadSession(for: address, context: context) else {
                throw SignalError.sessionNotFound("\(address)")
            }
            return session
        }
    }

    public func storeSession(_ record: SessionRecord, for address: ProtocolAddress, context: StoreContext) throws {
        try transaction(context).save(record.serialize(), as: .session, Self.key(address))
    }

    /// Efface la session d'un appareil périmé (409 `stale` de Sesame, spec § 3.4).
    public func deleteSession(for address: ProtocolAddress, context: StoreContext) throws {
        try transaction(context).remove(.session, Self.key(address))
    }

    // MARK: - SenderKeyStore

    /// La clé de la ligne `senderKey` d'un auteur et d'une distribution : la même pour libsignal et pour l'effacement
    /// des clés de position en direct (`E2EELiveLocationSenderKeys`).
    static func senderKeyRow(userId: String, deviceId: UInt32, distributionId: UUID) -> String {
        "\(userId).\(deviceId).\(distributionId.uuidString)"
    }

    public func storeSenderKey(from sender: ProtocolAddress, distributionId: UUID, record: SenderKeyRecord, context: StoreContext) throws {
        let row = Self.senderKeyRow(userId: sender.name, deviceId: sender.deviceId, distributionId: distributionId)
        try transaction(context).save(record.serialize(), as: .senderKey, row)
    }

    public func loadSenderKey(from sender: ProtocolAddress, distributionId: UUID, context: StoreContext) throws -> SenderKeyRecord? {
        let row = Self.senderKeyRow(userId: sender.name, deviceId: sender.deviceId, distributionId: distributionId)
        return try transaction(context).load(.senderKey, row).map { try SenderKeyRecord(bytes: $0) }
    }
}
