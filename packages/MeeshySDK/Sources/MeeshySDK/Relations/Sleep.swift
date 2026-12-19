import Foundation

// LE SOMMEIL DÉDUIT (#18740, TEL-04) — la lecture Swift du contrat `packages/shared/types/sleep.ts`.
//
// « Awa dort depuis 23 h 40 » / « réveillé·e depuis 7 h 05 » chez ses Proches et Sangs qui en ont reçu l'accord. C'est
// l'APPAREIL qui déduit (charge nocturne et inactivité) ou la personne qui corrige à la main ; il rapporte
// `POST /me/device/sleep { state, since, source }` — rien d'autre. Chaque lecteur autorisé lit `GET /relations/sleep`
// et reçoit `sleep:updated` / `sleep:cleared` dans sa room. Aucun push, jamais un message de conversation. Un état porte
// `expiresAt` : passé ce délai, il ne s'affiche plus. Les charges DESCENDANTES tolèrent un champ inconnu, une source
// inconnue (lue `inferred`) et une annonce d'un genre inconnu (ignorée, l'état reste).

public enum SleepContract {
    /// `SLEEP_CONFIG.maxReportAgeMinutes` : un début plus ancien est refusé par la passerelle.
    public static let maxReportAge: TimeInterval = 1_440 * 60
    /// `SLEEP_CONFIG.maxFutureSkewMinutes` : la dérive d'horloge tolérée vers le futur.
    public static let maxFutureSkew: TimeInterval = 5 * 60
}

/// `SLEEP_STATES`.
public enum SleepStateValue: String, Sendable, Equatable, CaseIterable, Codable {
    case asleep
    case awake
}

/// `SLEEP_SOURCES` — d'où vient l'état : déduit par l'appareil, ou corrigé à la main.
public enum SleepSource: String, Sendable, Equatable, CaseIterable, Codable {
    case inferred
    case manual
}

/// `SLEEP_ANNOUNCEMENT_KINDS`.
public enum SleepAnnouncementKind: String, Sendable, Equatable, CaseIterable {
    case woke
}

/// `SleepAnnouncement` — ce qui fait défiler la SyncPill, jamais un message.
public struct SleepAnnouncement: Sendable, Equatable {
    public let kind: SleepAnnouncementKind
    public let at: Date

    public init(kind: SleepAnnouncementKind, at: Date) {
        self.kind = kind
        self.at = at
    }
}

extension SleepAnnouncement: Decodable {
    private enum CodingKeys: String, CodingKey { case kind, at }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let kind = SleepAnnouncementKind(rawValue: try c.decode(String.self, forKey: .kind)) else {
            throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "annonce inconnue")
        }
        self.init(kind: kind, at: try SleepWire.instant(c, .at))
    }
}

/// `SleepState` — `userId` dort ou est réveillé·e depuis `since` (arrondi par le serveur), d'après `source` ; l'état
/// cesse d'être servi à `expiresAt`. Cinq champs, et rien d'autre : c'est aussi tout ce qui se range au repos.
public struct SleepState: Sendable, Equatable, Codable {
    public let userId: String
    public let state: SleepStateValue
    public let since: Date
    public let source: SleepSource
    public let expiresAt: Date

    public init(userId: String, state: SleepStateValue, since: Date, source: SleepSource, expiresAt: Date) {
        self.userId = userId
        self.state = state
        self.since = since
        self.source = source
        self.expiresAt = expiresAt
    }

    /// Passé `expiresAt`, l'état ne s'affiche plus, même sans `sleep:cleared`.
    public func isExpired(at now: Date) -> Bool {
        now >= expiresAt
    }

    private enum CodingKeys: String, CodingKey { case userId, state, since, source, expiresAt }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try c.decode(String.self, forKey: .userId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "userId vide")
        }
        guard let state = SleepStateValue(rawValue: try c.decode(String.self, forKey: .state)) else {
            throw DecodingError.dataCorruptedError(forKey: .state, in: c, debugDescription: "état inconnu")
        }
        let source = ((try? c.decodeIfPresent(String.self, forKey: .source)) ?? nil).flatMap(SleepSource.init(rawValue:))
        self.init(userId: userId, state: state,
                  since: try SleepWire.instant(c, .since),
                  source: source ?? .inferred,
                  expiresAt: try SleepWire.instant(c, .expiresAt))
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(userId, forKey: .userId)
        try c.encode(state, forKey: .state)
        try c.encode(WireDate.string(from: since), forKey: .since)
        try c.encode(source, forKey: .source)
        try c.encode(WireDate.string(from: expiresAt), forKey: .expiresAt)
    }
}

/// `sleep:updated` — l'état servi au lecteur, qui REMPLACE le précédent, et l'annonce du réveil pour la SyncPill.
public struct SleepUpdated: Decodable, Sendable, Equatable {
    public let userId: String
    public let state: SleepState
    public let announcement: SleepAnnouncement?

    public init(userId: String, state: SleepState, announcement: SleepAnnouncement? = nil) {
        self.userId = userId
        self.state = state
        self.announcement = announcement
    }

    private enum CodingKeys: String, CodingKey { case userId, state, announcement }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let state = try c.decode(SleepState.self, forKey: .state)
        let userId = (try? c.decode(String.self, forKey: .userId)) ?? state.userId
        guard userId == state.userId else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "état d'une autre personne")
        }
        self.init(userId: userId, state: state,
                  announcement: (try? c.decodeIfPresent(SleepAnnouncement.self, forKey: .announcement)) ?? nil)
    }
}

/// `sleep:cleared` — le sommeil ne m'est plus servi : l'état disparaît.
public struct SleepCleared: Decodable, Sendable, Equatable {
    public let userId: String

    public init(userId: String) {
        self.userId = userId
    }

    private enum CodingKeys: String, CodingKey { case userId }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try c.decode(String.self, forKey: .userId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "userId vide")
        }
        self.init(userId: userId)
    }
}

/// `GET /relations/sleep` — les états servis à moi. Un élément illisible est écarté.
public struct SleepSnapshot: Decodable, Sendable, Equatable {
    public let items: [SleepState]

    public init(items: [SleepState]) {
        self.items = items
    }

    private enum CodingKeys: String, CodingKey { case items }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let lenient = (try? c.decodeIfPresent([Lenient].self, forKey: .items)) ?? nil
        items = (lenient ?? []).compactMap(\.value)
    }

    private struct Lenient: Decodable {
        let value: SleepState?

        init(from decoder: Decoder) throws {
            value = try? SleepState(from: decoder)
        }
    }
}

/// `sleepReportSchema` — strict : `{state, since, source}`, ni charge, ni durée, ni mesure.
public struct SleepReport: Encodable, Sendable, Equatable {
    public let state: SleepStateValue
    public let since: Date
    public let source: SleepSource

    public init(state: SleepStateValue, since: Date, source: SleepSource) {
        self.state = state
        self.since = since
        self.source = source
    }

    private enum CodingKeys: String, CodingKey { case state, since, source }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(state, forKey: .state)
        try c.encode(WireDate.string(from: since), forKey: .since)
        try c.encode(source, forKey: .source)
    }
}

/// Ce que la passerelle a répondu au rapport (`SleepReportAck` et ses refus).
public enum SleepReportOutcome: Sendable, Equatable {
    /// `recorded: true` — l'état est rangé.
    case recorded
    /// `recorded: false` — rien n'a été rangé (autre appareil, inférence tenue par une correction) : inutile de renvoyer.
    case ignored
    /// 403 `SLEEP_CONSENT_REQUIRED` : sans accord, plus rien ne part de cet appareil.
    case consentRequired
    /// 400 (`SLEEP_REPORT_TOO_OLD`, `SLEEP_REPORT_IN_FUTURE`) : ce rapport ne sera jamais accepté.
    case rejected
    /// Hors ligne, 503 `SLEEP_BUSY` ou erreur serveur : le rapport est à refaire.
    case failed
}

/// `SleepConsentSettings` — mon accord explicite et la version du texte en vigueur ; un texte changé se reconsent.
public struct SleepConsentSettings: Decodable, Sendable, Equatable {
    public let consentedAt: Date?
    public let consentVersion: String?
    public let currentVersion: String

    public init(consentedAt: Date?, consentVersion: String?, currentVersion: String) {
        self.consentedAt = consentedAt
        self.consentVersion = consentVersion
        self.currentVersion = currentVersion
    }

    /// L'accord vaut seulement s'il porte sur le texte en vigueur (`isSleepConsentCurrent`).
    public var isConsented: Bool {
        consentedAt != nil && consentVersion == currentVersion
    }

    /// Le même texte, sans accord : ce que montre un retrait posé tout de suite.
    public var withdrawn: SleepConsentSettings {
        SleepConsentSettings(consentedAt: nil, consentVersion: nil, currentVersion: currentVersion)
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

/// `sleepConsentUpdateSchema` — strict : `{consented: true, version}` ou `{consented: false}`.
public struct SleepConsentUpdate: Encodable, Sendable, Equatable {
    public let version: String?

    /// L'accord donné, sur la version lue (`currentVersion` du GET).
    public static func consent(version: String) -> SleepConsentUpdate { SleepConsentUpdate(version: version) }
    /// Le retrait : la collecte s'arrête et l'état s'efface chez tous les lecteurs.
    public static let withdraw = SleepConsentUpdate(version: nil)

    private enum CodingKeys: String, CodingKey { case consented, version }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(version != nil, forKey: .consented)
        try c.encodeIfPresent(version, forKey: .version)
    }
}

/// Ce que la passerelle a répondu à un changement d'accord.
public enum SleepConsentOutcome: Sendable, Equatable {
    case saved(SleepConsentSettings)
    /// 403 `SLEEP_CONSENT_MINOR` : l'accord est réservé aux 15 ans et plus.
    case minor
    /// 400 `SLEEP_CONSENT_VERSION_STALE` : le texte lu n'est plus en vigueur, il faut le relire.
    case staleVersion
    case failed
}

/// `SleepPersonSettings` — `isShared` (clé `shared`) : cette personne voit-elle si je dors ? Fermé tant que je ne l'ouvre
/// pas, au Proche comme au Sang.
public struct SleepPersonSettings: Codable, Sendable, Equatable {
    public let userId: String
    public let isShared: Bool

    public init(userId: String, isShared: Bool) {
        self.userId = userId
        self.isShared = isShared
    }

    private enum CodingKeys: String, CodingKey {
        case userId
        case isShared = "shared"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        userId = try c.decode(String.self, forKey: .userId)
        isShared = (try? c.decodeIfPresent(Bool.self, forKey: .isShared)) ?? false
    }
}

/// `sleepPersonSettingsUpdateSchema` — strict : `{shared}` et rien d'autre.
public struct SleepPersonSettingsUpdate: Encodable, Sendable, Equatable {
    public let isShared: Bool

    public init(isShared: Bool) {
        self.isShared = isShared
    }

    private enum CodingKeys: String, CodingKey {
        case isShared = "shared"
    }
}

/// Un instant du fil, illisible ⇒ refusé.
enum SleepWire {
    static func instant<Key: CodingKey>(_ c: KeyedDecodingContainer<Key>, _ key: Key) throws -> Date {
        guard let date = WireDate.date(from: try c.decode(String.self, forKey: key)) else {
            throw DecodingError.dataCorruptedError(forKey: key, in: c, debugDescription: "instant illisible")
        }
        return date
    }
}
