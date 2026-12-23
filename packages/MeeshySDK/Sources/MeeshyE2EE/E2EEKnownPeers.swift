import Foundation
import os

/// **Les contacts que ce compte a connus chiffrés sur cet appareil** (#20181) :
/// un appareil listé, une session ouverte, une enveloppe ouverte.
///
/// Modèle de menace : serveur compromis ACTIF. Il choisit ce que l'annuaire
/// liste, ET il peut faire vider le coffre (`E2EE_DEVICE_NOT_BOUND`, puis
/// `E2EE_IDENTITY_REVOKED`, puis `E2EEDeviceRegistrar.reset()`). Tant que « déjà
/// connu » ne vivait que dans le coffre, ces deux gestes suffisaient pour qu'un
/// contact chiffré passe pour un contact qui n'a jamais eu d'appareil, et que
/// son message parte en clair dans le tête-à-tête lisible. Ce registre vit donc
/// HORS du coffre, par compte, et n'a pas d'oubli : il ne sait que FERMER la
/// redirection automatique, jamais l'ouvrir.
///
/// Il ne range que des identifiants de comptes, aucun contenu, aucune clé.
public protocol E2EEKnownPeersProviding: Sendable {
    func remember(_ peerUserId: String, for accountUserId: String)
    func knows(_ peerUserId: String, for accountUserId: String) -> Bool
}

/// Le registre rangé dans les préférences du groupe d'apps : l'extension de
/// notification qui ouvre une enveloppe l'alimente comme l'app. UNE entrée par
/// couple compte/contact : deux processus n'y font jamais de relecture-réécriture
/// concurrente.
public final class E2EEKnownPeersDefaults: E2EEKnownPeersProviding {
    public static let shared = E2EEKnownPeersDefaults(
        defaults: UserDefaults(suiteName: "group.me.meeshy.apps") ?? .standard
    )

    private let defaults: OSAllocatedUnfairLock<UserDefaults>

    public init(defaults: UserDefaults) {
        self.defaults = OSAllocatedUnfairLock(uncheckedState: defaults)
    }

    public func remember(_ peerUserId: String, for accountUserId: String) {
        guard !peerUserId.isEmpty, !accountUserId.isEmpty, !knows(peerUserId, for: accountUserId) else { return }
        let key = Self.key(peerUserId, accountUserId)
        defaults.withLock { $0.set(true, forKey: key) }
    }

    public func knows(_ peerUserId: String, for accountUserId: String) -> Bool {
        let key = Self.key(peerUserId, accountUserId)
        return defaults.withLock { $0.bool(forKey: key) }
    }

    private static func key(_ peerUserId: String, _ accountUserId: String) -> String {
        "meeshy.e2ee.knownPeers.v1.\(E2EEAccountId.normalized(accountUserId)).\(E2EEAccountId.normalized(peerUserId))"
    }
}

/// Un registre en mémoire, pour les tests et les aperçus.
public final class E2EEInMemoryKnownPeers: E2EEKnownPeersProviding {
    private let known = OSAllocatedUnfairLock<Set<[String]>>(initialState: [])

    public init() {}

    public func remember(_ peerUserId: String, for accountUserId: String) {
        let entry = Self.entry(peerUserId, accountUserId)
        known.withLock { _ = $0.insert(entry) }
    }

    public func knows(_ peerUserId: String, for accountUserId: String) -> Bool {
        let entry = Self.entry(peerUserId, accountUserId)
        return known.withLock { $0.contains(entry) }
    }

    private static func entry(_ peerUserId: String, _ accountUserId: String) -> [String] {
        [E2EEAccountId.normalized(accountUserId), E2EEAccountId.normalized(peerUserId)]
    }
}

/// Les contacts que CE coffre a connus chiffrés : une session, même archivée,
/// ou une identité épinglée. Lus dans la transaction de l'appelant ; les clés de
/// ligne se lisent même quand les lignes ne s'ouvrent plus.
enum E2EEVaultPeers {
    static func accounts(in transaction: any E2EERecordTransaction) throws -> Set<String> {
        let kinds: [E2EERecordKind] = [.session, .remoteIdentity]
        return Set(try kinds.flatMap { try transaction.keys(of: $0) }.compactMap { E2EEPeerIdentityRecords.parts(of: $0)?.userId })
    }

    static func contains(_ userId: String, in transaction: any E2EERecordTransaction) throws -> Bool {
        try accounts(in: transaction).contains { E2EEAccountId.same($0, userId) }
    }
}
