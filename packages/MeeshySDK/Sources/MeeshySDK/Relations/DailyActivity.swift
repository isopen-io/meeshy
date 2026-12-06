import Foundation

// MES PAS DU JOUR (#18750, SAN-04) — la lecture Swift du contrat `packages/shared/types/activity.ts`.
//
// Donnée de santé PAR INFÉRENCE (art. 9 RGPD, analyse de conformité de SAN-04, § 2.3) : rien ne part sans l'ACCORD
// EXPLICITE, versionné et PROPRE de la personne (jamais celui de la chute, du sommeil ni du malaise), refusé sous 15 ans
// déclarés. Le podomètre de l'appareil rapporte les pas et, s'il la connaît, la distance du JOUR LOCAL
// (`POST /me/device/activity`) ; la passerelle ARRONDIT et sert la valeur à chaque Sang autorisé
// (`activity:updated`), jusqu'à minuit local + 2 h. Aucun push, aucune annonce, aucune notification. Les charges
// DESCENDANTES sont lues avec tolérance : un état illisible retire l'état tenu.

public enum DailyActivityContract {
    /// `ACTIVITY_CONSENT_MINIMUM_AGE` : sous cet âge déclaré, l'accord est refusé (`ACTIVITY_CONSENT_MINOR`).
    public static let consentMinimumAge = 15
    /// `ACTIVITY_CONFIG.stepsGranularity` : les pas se gardent à la centaine INFÉRIEURE.
    public static let stepsGranularity = 100
    /// `ACTIVITY_CONFIG.distanceGranularityMeters` : la distance se garde à 100 m près.
    public static let distanceGranularityMeters = 100
    /// `ACTIVITY_CONFIG.maxSteps` : au-delà, le rapport est absurde (400).
    public static let maxSteps = 200_000
    /// `ACTIVITY_CONFIG.maxDistanceMeters` : au-delà (300 km), le rapport est absurde (400).
    public static let maxDistanceMeters = 300_000
    /// `ACTIVITY_CONFIG.graceAfterMidnightMinutes` : l'état survit de ce délai à minuit local de l'émetteur.
    public static let graceAfterMidnight: TimeInterval = 120 * 60
    /// Au plus un rapport toutes les 15 min, et seulement quand la valeur arrondie change.
    public static let reportInterval: TimeInterval = 15 * 60
}

/// `DailyActivityState` — les pas du jour d'un Sang, servis À MOI : le jour LOCAL de l'émetteur, les valeurs arrondies, le
/// dernier changement à la minute et la fin de service. La distance est absente quand l'appareil ne la connaît pas.
public struct DailyActivityState: Sendable, Equatable, Codable {
    public let userId: String
    public let day: String
    public let steps: Int
    public let distanceMeters: Int?
    public let updatedAt: Date
    public let expiresAt: Date

    public init(userId: String, day: String, steps: Int, distanceMeters: Int?, updatedAt: Date, expiresAt: Date) {
        self.userId = userId
        self.day = day
        self.steps = steps
        self.distanceMeters = distanceMeters
        self.updatedAt = updatedAt
        self.expiresAt = expiresAt
    }

    /// Passé `expiresAt`, l'état ne s'affiche plus, même sans `activity:cleared` : l'expiration est silencieuse.
    public func isExpired(at now: Date) -> Bool {
        now >= expiresAt
    }

    /// Le jour de l'émetteur est-il encore « aujourd'hui » ? La passerelle sert l'état jusqu'à minuit local + 2 h : passé
    /// minuit chez l'émetteur, « aujourd'hui » serait faux pendant ces deux heures, et la valeur ne se montre plus.
    public func isToday(at now: Date) -> Bool {
        now < expiresAt.addingTimeInterval(-DailyActivityContract.graceAfterMidnight)
    }

    private enum CodingKeys: String, CodingKey { case userId, day, steps, distanceMeters, updatedAt, expiresAt }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try c.decode(String.self, forKey: .userId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "userId vide")
        }
        let day = try c.decode(String.self, forKey: .day)
        guard DailyActivityDay.isCalendarDay(day) else {
            throw DecodingError.dataCorruptedError(forKey: .day, in: c, debugDescription: "jour illisible")
        }
        let steps = try c.decode(Int.self, forKey: .steps)
        guard steps >= 0 else {
            throw DecodingError.dataCorruptedError(forKey: .steps, in: c, debugDescription: "pas négatifs")
        }
        let distance = (try? c.decodeIfPresent(Int.self, forKey: .distanceMeters)) ?? nil
        self.init(userId: userId, day: day, steps: steps,
                  distanceMeters: distance.flatMap { $0 >= 0 ? $0 : nil },
                  updatedAt: try DailyActivityWire.instant(c, .updatedAt),
                  expiresAt: try DailyActivityWire.instant(c, .expiresAt))
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(userId, forKey: .userId)
        try c.encode(day, forKey: .day)
        try c.encode(steps, forKey: .steps)
        try c.encodeIfPresent(distanceMeters, forKey: .distanceMeters)
        try c.encode(WireDate.string(from: updatedAt), forKey: .updatedAt)
        try c.encode(WireDate.string(from: expiresAt), forKey: .expiresAt)
    }
}

/// `activity:updated` — l'état servi, qui REMPLACE le précédent. `state` vaut `nil` quand il est illisible : l'état tenu
/// s'efface plutôt que de rester faux.
public struct DailyActivityUpdated: Decodable, Sendable, Equatable {
    public let userId: String
    public let state: DailyActivityState?

    public init(userId: String, state: DailyActivityState?) {
        self.userId = userId
        self.state = state
    }

    private enum CodingKeys: String, CodingKey { case userId, state }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try c.decode(String.self, forKey: .userId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "userId vide")
        }
        let state = (try? c.decodeIfPresent(DailyActivityState.self, forKey: .state)) ?? nil
        if let state, state.userId != userId {
            throw DecodingError.dataCorruptedError(forKey: .state, in: c, debugDescription: "état d'une autre personne")
        }
        self.init(userId: userId, state: state)
    }
}

/// `activity:cleared` — l'état ne m'est plus servi (accord ou accès retiré) : il disparaît.
public struct DailyActivityCleared: Decodable, Sendable, Equatable {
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

/// `GET /relations/activity` — les états servis à moi. Un élément illisible est écarté.
public struct DailyActivitySnapshot: Decodable, Sendable, Equatable {
    public let items: [DailyActivityState]

    public init(items: [DailyActivityState]) {
        self.items = items
    }

    private enum CodingKeys: String, CodingKey { case items }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let lenient = (try? c.decodeIfPresent([Lenient].self, forKey: .items)) ?? nil
        items = (lenient ?? []).compactMap(\.value)
    }

    private struct Lenient: Decodable {
        let value: DailyActivityState?

        init(from decoder: Decoder) throws {
            value = try? DailyActivityState(from: decoder)
        }
    }
}

/// `activityReportSchema` — strict : le jour local, ses pas, sa distance si l'appareil la connaît, son fuseau. Rien
/// d'autre : ni heure par heure, ni position.
public struct DailyActivityReport: Encodable, Sendable, Equatable {
    public let day: String
    public let steps: Int
    public let distanceMeters: Int?
    public let timezone: String

    public init(day: String, steps: Int, distanceMeters: Int?, timezone: String) {
        self.day = day
        self.steps = steps
        self.distanceMeters = distanceMeters
        self.timezone = timezone
    }

    private enum CodingKeys: String, CodingKey { case day, steps, distanceMeters, timezone }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(day, forKey: .day)
        try c.encode(steps, forKey: .steps)
        try c.encodeIfPresent(distanceMeters, forKey: .distanceMeters)
        try c.encode(timezone, forKey: .timezone)
    }
}

/// `DailyActivityReportAck` — `recorded` quand la valeur ARRONDIE servie a changé ; les valeurs servies, arrondies.
public struct DailyActivityReportAck: Decodable, Sendable, Equatable {
    public let recorded: Bool
    public let steps: Int
    public let distanceMeters: Int?

    public init(recorded: Bool, steps: Int, distanceMeters: Int? = nil) {
        self.recorded = recorded
        self.steps = steps
        self.distanceMeters = distanceMeters
    }

    private enum CodingKeys: String, CodingKey { case recorded, steps, distanceMeters }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(recorded: (try? c.decodeIfPresent(Bool.self, forKey: .recorded)) ?? false,
                  steps: (try? c.decodeIfPresent(Int.self, forKey: .steps)) ?? 0,
                  distanceMeters: (try? c.decodeIfPresent(Int.self, forKey: .distanceMeters)) ?? nil)
    }
}

/// Ce que la passerelle a répondu à un rapport de pas.
public enum DailyActivityReportOutcome: Sendable, Equatable {
    /// Accepté (`recorded: false` quand la valeur arrondie n'a pas changé).
    case accepted(DailyActivityReportAck)
    /// 400 (`ACTIVITY_REPORT_WRONG_DAY`, corps illisible) : ce rapport ne sera jamais accepté.
    case rejected
    /// 403 `ACTIVITY_CONSENT_REQUIRED` : l'accord n'est pas (ou plus) en vigueur, rien ne doit partir.
    case consentRequired
    /// Hors ligne, 503 `ACTIVITY_BUSY` ou erreur serveur : à refaire plus tard.
    case failed
}

/// `DailyActivityConsentSettings` — mon accord explicite et la version du texte en vigueur ; un texte changé se reconsent.
public struct DailyActivityConsentSettings: Decodable, Sendable, Equatable {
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

/// `activityConsentUpdateSchema` — strict : `{consented: true, version}` ou `{consented: false}`.
public struct DailyActivityConsentUpdate: Encodable, Sendable, Equatable {
    public let version: String?

    /// L'accord donné, sur la version lue à l'écran.
    public static func consent(version: String) -> DailyActivityConsentUpdate { DailyActivityConsentUpdate(version: version) }
    /// Le retrait : la collecte s'arrête, l'état s'efface chez mes Sangs.
    public static let withdraw = DailyActivityConsentUpdate(version: nil)

    private enum CodingKeys: String, CodingKey { case consented, version }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(version != nil, forKey: .consented)
        try c.encodeIfPresent(version, forKey: .version)
    }
}

/// Ce que la passerelle a répondu à un changement d'accord.
public enum DailyActivityConsentOutcome: Sendable, Equatable {
    case saved(DailyActivityConsentSettings)
    /// 403 `ACTIVITY_CONSENT_MINOR` : l'accord est réservé aux 15 ans et plus.
    case minor
    /// 400 `ACTIVITY_CONSENT_VERSION_STALE` : le texte lu n'est plus en vigueur, il faut le relire.
    case staleVersion
    /// 503 `ACTIVITY_BUSY` au retrait : l'accord est DÉJÀ effacé côté serveur, le retrait se rejoue.
    case busy
    case failed
}

/// `DailyActivityPersonSettings` — `isShared` (clé `shared`) : ce Sang voit-il mes pas du jour ? Vrai par défaut au Sang une
/// fois l'accord global donné ; jamais verrouillé (`lockedByLevel` toujours faux pour ce réglage).
public struct DailyActivityPersonSettings: Codable, Sendable, Equatable {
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

/// `activityPersonSettingsUpdateSchema` — strict : `{shared}` et rien d'autre.
public struct DailyActivityPersonSettingsUpdate: Encodable, Sendable, Equatable {
    public let isShared: Bool

    public init(isShared: Bool) {
        self.isShared = isShared
    }

    private enum CodingKeys: String, CodingKey {
        case isShared = "shared"
    }
}

/// Un instant du fil, illisible ⇒ refusé.
enum DailyActivityWire {
    static func instant<Key: CodingKey>(_ c: KeyedDecodingContainer<Key>, _ key: Key) throws -> Date {
        guard let date = WireDate.date(from: try c.decode(String.self, forKey: key)) else {
            throw DecodingError.dataCorruptedError(forKey: key, in: c, debugDescription: "instant illisible")
        }
        return date
    }
}
