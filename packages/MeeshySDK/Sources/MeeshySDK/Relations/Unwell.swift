import Foundation

// « JE NE ME SENS PAS BIEN » (#18749, SAN-02) — la lecture Swift du contrat `packages/shared/types/unwell.ts`.
//
// Donnée de santé PAR NATURE (art. 9 RGPD) : rien ne part sans l'ACCORD EXPLICITE, versionné et PROPRE de la personne
// (jamais celui de la chute ni du sommeil), refusé sous 15 ans déclarés. D'un geste, `POST /me/health/unwell
// { state: 'unwell' }` — un état FERMÉ, aucun texte libre — prévient chaque Sang autorisé : `unwell:declared` dans sa
// room, et un push NEUTRE (`circle_signal`, « {nom} a besoin de toi » / « Ouvre Meeshy »). « Ça va mieux » (`DELETE`)
// le retire (`unwell:cleared`). L'état dure 12 h au plus ; passé `expiresAt`, il ne s'affiche plus. Jamais un message
// de conversation. Les charges DESCENDANTES tolèrent une annonce ou une raison inconnue (champ ignoré) ; un état
// illisible retire l'état tenu.

public enum UnwellContract {
    /// `UNWELL_CONFIG.stateTtlMinutes` : l'état cesse d'être servi 12 h après la déclaration.
    public static let stateTtl: TimeInterval = 720 * 60
    /// `UNWELL_CONSENT_MINIMUM_AGE` : sous cet âge déclaré, l'accord est refusé (`UNWELL_CONSENT_MINOR`).
    public static let consentMinimumAge = 15
    /// `CIRCLE_SIGNAL_PUSH_TYPE` : le push est neutre, « {nom} a besoin de toi ».
    public static let circleSignalPushType = "circle_signal"
    /// La levée, poussée sous le même `collapseId` et le même fil : elle remplace la bannière et retire l'état.
    public static let circleSignalClearedPushType = "circle_signal_cleared"
    /// La catégorie iOS du push (`CIRCLE_SIGNAL_PUSH_CATEGORY`).
    public static let circleSignalCategory = "MEESHY_CIRCLE_SIGNAL"
}

/// `UNWELL_CLEARED_REASONS`. Une raison inconnue de ce client se tait (`nil`) : l'état disparaît quand même.
public enum UnwellClearedReason: String, Sendable, Equatable, CaseIterable {
    /// « Ça va mieux ».
    case better
    /// L'état ne m'est plus servi (accord ou accès retiré).
    case withdrawn
}

/// `UnwellState` — l'état servi À MOI : `userId` ne se sent pas bien depuis `since` (à la minute) ; il cesse d'être
/// servi à `expiresAt`. Trois champs, et rien d'autre : c'est aussi tout ce qui se range au repos.
public struct UnwellState: Sendable, Equatable, Codable {
    public let userId: String
    public let since: Date
    public let expiresAt: Date

    public init(userId: String, since: Date, expiresAt: Date) {
        self.userId = userId
        self.since = since
        self.expiresAt = expiresAt
    }

    /// Passé `expiresAt`, l'état ne s'affiche plus, même sans `unwell:cleared` : l'expiration est silencieuse.
    public func isExpired(at now: Date) -> Bool {
        now >= expiresAt
    }

    private enum CodingKeys: String, CodingKey { case userId, since, expiresAt }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try c.decode(String.self, forKey: .userId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "userId vide")
        }
        self.init(userId: userId,
                  since: try UnwellWire.instant(c, .since),
                  expiresAt: try UnwellWire.instant(c, .expiresAt))
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(userId, forKey: .userId)
        try c.encode(WireDate.string(from: since), forKey: .since)
        try c.encode(WireDate.string(from: expiresAt), forKey: .expiresAt)
    }
}

/// `unwell:declared` — l'état servi, qui REMPLACE le précédent. `state` vaut `nil` quand il est illisible (instant
/// illisible, absent) : l'état tenu s'efface plutôt que de rester faux. `announcedAt` n'est posé que pour une annonce
/// `declared` lisible — une annonce inconnue se tait, l'événement reste.
public struct UnwellDeclared: Decodable, Sendable, Equatable {
    public let userId: String
    public let state: UnwellState?
    public let announcedAt: Date?

    public init(userId: String, state: UnwellState?, announcedAt: Date? = nil) {
        self.userId = userId
        self.state = state
        self.announcedAt = announcedAt
    }

    private enum CodingKeys: String, CodingKey { case userId, state, announcement }
    private enum AnnouncementKeys: String, CodingKey { case kind, at }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try c.decode(String.self, forKey: .userId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "userId vide")
        }
        let state = (try? c.decodeIfPresent(UnwellState.self, forKey: .state)) ?? nil
        if let state, state.userId != userId {
            throw DecodingError.dataCorruptedError(forKey: .state, in: c, debugDescription: "état d'une autre personne")
        }
        self.init(userId: userId, state: state, announcedAt: Self.announcedAt(c))
    }

    private static func announcedAt(_ c: KeyedDecodingContainer<CodingKeys>) -> Date? {
        guard let announcement = try? c.nestedContainer(keyedBy: AnnouncementKeys.self, forKey: .announcement),
              (try? announcement.decode(String.self, forKey: .kind)) == "declared" else { return nil }
        return try? UnwellWire.instant(announcement, .at)
    }
}

/// `unwell:cleared` — « Ça va mieux », ou l'état ne m'est plus servi : il disparaît.
public struct UnwellCleared: Decodable, Sendable, Equatable {
    public let userId: String
    public let reason: UnwellClearedReason?

    public init(userId: String, reason: UnwellClearedReason? = nil) {
        self.userId = userId
        self.reason = reason
    }

    private enum CodingKeys: String, CodingKey { case userId, reason }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try c.decode(String.self, forKey: .userId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "userId vide")
        }
        let raw = (try? c.decodeIfPresent(String.self, forKey: .reason)) ?? nil
        self.init(userId: userId, reason: raw.flatMap(UnwellClearedReason.init(rawValue:)))
    }
}

/// `GET /relations/unwell` — les états servis à moi. Un élément illisible est écarté.
public struct UnwellSnapshot: Decodable, Sendable, Equatable {
    public let items: [UnwellState]

    public init(items: [UnwellState]) {
        self.items = items
    }

    private enum CodingKeys: String, CodingKey { case items }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let lenient = (try? c.decodeIfPresent([Lenient].self, forKey: .items)) ?? nil
        items = (lenient ?? []).compactMap(\.value)
    }

    private struct Lenient: Decodable {
        let value: UnwellState?

        init(from decoder: Decoder) throws {
            value = try? UnwellState(from: decoder)
        }
    }
}

/// `unwellDeclareSchema` — strict : `{ state: 'unwell' }`, ni texte, ni symptôme, ni heure.
public struct UnwellDeclare: Encodable, Sendable, Equatable {
    public init() {}

    private enum CodingKeys: String, CodingKey { case state }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode("unwell", forKey: .state)
    }
}

/// `UnwellDeclareAck` — `recorded: false` quand un état était déjà déclaré (rien n'est repoussé) ; `servedCount`, le
/// nombre de Sangs qui le voient.
public struct UnwellDeclareAck: Decodable, Sendable, Equatable {
    public let recorded: Bool
    public let since: Date
    public let expiresAt: Date
    public let servedCount: Int

    public init(recorded: Bool, since: Date, expiresAt: Date, servedCount: Int) {
        self.recorded = recorded
        self.since = since
        self.expiresAt = expiresAt
        self.servedCount = servedCount
    }

    private enum CodingKeys: String, CodingKey { case recorded, since, expiresAt, servedCount }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(recorded: (try? c.decodeIfPresent(Bool.self, forKey: .recorded)) ?? true,
                  since: try UnwellWire.instant(c, .since),
                  expiresAt: try UnwellWire.instant(c, .expiresAt),
                  servedCount: (try? c.decodeIfPresent(Int.self, forKey: .servedCount)) ?? 0)
    }
}

/// Ce que la passerelle a répondu à « Je ne me sens pas bien ».
public enum UnwellDeclareOutcome: Sendable, Equatable {
    /// Déclaré (ou déjà déclaré : `recorded == false`) — mes Sangs le voient.
    case declared(UnwellDeclareAck)
    /// 403 `UNWELL_CONSENT_REQUIRED` : pas d'accord, ou un accord sur un texte périmé — l'accord s'ouvre.
    case consentRequired
    /// 503 `UNWELL_BUSY` : à retenter dans un instant.
    case busy
    /// Hors ligne ou erreur serveur.
    case failed
}

/// Ce que la passerelle a répondu à « Ça va mieux ».
public enum UnwellClearOutcome: Sendable, Equatable {
    /// `cleared: false` quand aucun état n'était déclaré.
    case cleared(Bool)
    /// 503 `UNWELL_BUSY` : à retenter.
    case busy
    case failed
}

/// `UnwellConsentSettings` — mon accord explicite et la version du texte en vigueur ; un texte changé se reconsent.
public struct UnwellConsentSettings: Decodable, Sendable, Equatable {
    public let consentedAt: Date?
    public let consentVersion: String?
    public let currentVersion: String

    public init(consentedAt: Date?, consentVersion: String?, currentVersion: String) {
        self.consentedAt = consentedAt
        self.consentVersion = consentVersion
        self.currentVersion = currentVersion
    }

    /// L'accord vaut seulement s'il porte sur le texte en vigueur.
    public var isConsented: Bool {
        consentedAt != nil && consentVersion == currentVersion
    }

    /// Un accord donné sur un texte qui n'est plus en vigueur : il se redemande.
    public var isStale: Bool {
        consentedAt != nil && consentVersion != currentVersion
    }

    private enum CodingKeys: String, CodingKey { case consentedAt, consentVersion, currentVersion }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let at = (try? c.decodeIfPresent(String.self, forKey: .consentedAt)) ?? nil
        self.init(consentedAt: at.flatMap(WireDate.date(from:)),
                  consentVersion: (try? c.decodeIfPresent(String.self, forKey: .consentVersion)) ?? nil,
                  currentVersion: try c.decode(String.self, forKey: .currentVersion))
    }
}

/// `unwellConsentUpdateSchema` — strict : `{consented: true, version}` ou `{consented: false}`.
public struct UnwellConsentUpdate: Encodable, Sendable, Equatable {
    public let version: String?

    /// L'accord donné, sur la version lue à l'écran.
    public static func consent(version: String) -> UnwellConsentUpdate { UnwellConsentUpdate(version: version) }
    /// Le retrait : la collecte s'arrête, l'état s'efface chez mes Sangs.
    public static let withdraw = UnwellConsentUpdate(version: nil)

    private enum CodingKeys: String, CodingKey { case consented, version }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(version != nil, forKey: .consented)
        try c.encodeIfPresent(version, forKey: .version)
    }
}

/// Ce que la passerelle a répondu à un changement d'accord.
public enum UnwellConsentOutcome: Sendable, Equatable {
    case saved(UnwellConsentSettings)
    /// 403 `UNWELL_CONSENT_MINOR` : l'accord est réservé aux 15 ans et plus.
    case minor
    /// 400 `UNWELL_CONSENT_VERSION_STALE` : le texte lu n'est plus en vigueur, il faut le relire.
    case staleVersion
    /// 503 `UNWELL_BUSY` au retrait : l'accord est DÉJÀ effacé côté serveur, le retrait se rejoue.
    case busy
    case failed
}

/// `UnwellPersonSettings` — `isShared` (clé `shared`) : ce Sang est-il prévenu si je ne me sens pas bien ? Vrai par
/// défaut au Sang une fois l'accord global donné ; jamais verrouillé (`lockedByLevel` toujours faux pour ce réglage).
public struct UnwellPersonSettings: Codable, Sendable, Equatable {
    public let userId: String
    public let isShared: Bool
    public let lockedByLevel: Bool?

    public init(userId: String, isShared: Bool, lockedByLevel: Bool? = nil) {
        self.userId = userId
        self.isShared = isShared
        self.lockedByLevel = lockedByLevel
    }

    private enum CodingKeys: String, CodingKey {
        case userId, lockedByLevel
        case isShared = "shared"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        userId = try c.decode(String.self, forKey: .userId)
        isShared = (try? c.decodeIfPresent(Bool.self, forKey: .isShared)) ?? false
        lockedByLevel = (try? c.decodeIfPresent(Bool.self, forKey: .lockedByLevel)) ?? nil
    }
}

/// `unwellPersonSettingsUpdateSchema` — strict : `{shared}` et rien d'autre.
public struct UnwellPersonSettingsUpdate: Encodable, Sendable, Equatable {
    public let isShared: Bool

    public init(isShared: Bool) {
        self.isShared = isShared
    }

    private enum CodingKeys: String, CodingKey {
        case isShared = "shared"
    }
}

/// Un instant du fil, illisible ⇒ refusé.
enum UnwellWire {
    static func instant<Key: CodingKey>(_ c: KeyedDecodingContainer<Key>, _ key: Key) throws -> Date {
        guard let date = WireDate.date(from: try c.decode(String.self, forKey: key)) else {
            throw DecodingError.dataCorruptedError(forKey: key, in: c, debugDescription: "instant illisible")
        }
        return date
    }
}
