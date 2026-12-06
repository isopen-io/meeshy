import Foundation

// « DISPO POUR UN APPEL » (#18743, TEL-07) — la lecture Swift du contrat `packages/shared/types/call-availability.ts`.
//
// Une intention DÉCLARÉE, jamais déduite : le geste vaut accord, aucun accord global. Je la pose d'un toucher pour une
// durée FERMÉE (`PUT /me/call-availability { until: 'hour' | 'evening', timezone }`), je l'éteins
// (`DELETE /me/call-availability`) et je relis mon état sur chacun de mes appareils (`GET /me/call-availability`).
// Chaque Ami autorisé reçoit `call-availability:updated` (qui REMPLACE l'état tenu) et `call-availability:cleared` ;
// l'expiration n'émet rien, le lecteur masque à `until`. Les charges DESCENDANTES tolèrent une annonce ou une raison
// inconnue (champ ignoré) ; un état illisible retire l'état tenu.

public enum CallAvailabilityContract {
    /// `CALL_AVAILABILITY_CONFIG.hourMinutes` : « 1 heure ».
    public static let hour: TimeInterval = 60 * 60
    /// `CALL_AVAILABILITY_CONFIG.eveningMaxMinutes` : « ce soir » s'arrête à minuit local, jamais plus de 12 h après.
    public static let eveningMax: TimeInterval = 720 * 60
    /// `CALL_AVAILABILITY_PUSH_TYPE` : la pose, « Awa est dispo pour un appel ».
    public static let pushType = "call_availability"
    /// `CALL_AVAILABILITY_ENDED_PUSH_TYPE` : la fin à la main, sous le même fil — elle retire la bannière livrée.
    public static let endedPushType = "call_availability_ended"
    /// La catégorie iOS du push.
    public static let category = "MEESHY_CALL_AVAILABILITY"
}

/// `CALL_AVAILABILITY_DURATIONS` : une durée FERMÉE, jamais une heure libre.
public enum CallAvailabilityDuration: String, Sendable, Equatable, CaseIterable {
    case hour
    case evening
}

/// `CALL_AVAILABILITY_CLEARED_REASONS`. Une raison inconnue de ce client se tait (`nil`) : l'état disparaît quand même.
public enum CallAvailabilityClearedReason: String, Sendable, Equatable, CaseIterable {
    /// Éteint à la main.
    case ended
    /// Le statut ne m'est plus servi (exclusion, lien, blocage, mode fantôme).
    case withdrawn
}

/// `CallAvailabilityState` — le statut servi À MOI : `userId` est dispo depuis `since` (à la minute) jusqu'à `until`
/// (minute supérieure). Trois champs, et rien d'autre : c'est aussi tout ce qui se range au repos.
public struct CallAvailabilityState: Sendable, Equatable, Codable {
    public let userId: String
    public let since: Date
    public let until: Date

    public init(userId: String, since: Date, until: Date) {
        self.userId = userId
        self.since = since
        self.until = until
    }

    /// Passé `until`, le statut ne s'affiche plus : l'expiration est silencieuse.
    public func isExpired(at now: Date) -> Bool {
        now >= until
    }

    private enum CodingKeys: String, CodingKey { case userId, since, until }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(userId: try CallAvailabilityWire.userId(c, .userId),
                  since: try CallAvailabilityWire.instant(c, .since),
                  until: try CallAvailabilityWire.instant(c, .until))
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(userId, forKey: .userId)
        try c.encode(WireDate.string(from: since), forKey: .since)
        try c.encode(WireDate.string(from: until), forKey: .until)
    }
}

/// `call-availability:updated` — le statut servi, qui REMPLACE le précédent. `state` vaut `nil` quand il est illisible :
/// l'état tenu s'efface plutôt que de rester faux. `announcedAt` n'est posé que pour une annonce `available` lisible —
/// une annonce inconnue se tait, l'événement reste.
public struct CallAvailabilityUpdated: Decodable, Sendable, Equatable {
    public let userId: String
    public let state: CallAvailabilityState?
    public let announcedAt: Date?

    public init(userId: String, state: CallAvailabilityState?, announcedAt: Date? = nil) {
        self.userId = userId
        self.state = state
        self.announcedAt = announcedAt
    }

    private enum CodingKeys: String, CodingKey { case userId, state, announcement }
    private enum AnnouncementKeys: String, CodingKey { case kind, at }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try CallAvailabilityWire.userId(c, .userId)
        let state = (try? c.decodeIfPresent(CallAvailabilityState.self, forKey: .state)) ?? nil
        if let state, state.userId != userId {
            throw DecodingError.dataCorruptedError(forKey: .state, in: c, debugDescription: "état d'une autre personne")
        }
        self.init(userId: userId, state: state, announcedAt: Self.announcedAt(c))
    }

    private static func announcedAt(_ c: KeyedDecodingContainer<CodingKeys>) -> Date? {
        guard let announcement = try? c.nestedContainer(keyedBy: AnnouncementKeys.self, forKey: .announcement),
              (try? announcement.decode(String.self, forKey: .kind)) == "available" else { return nil }
        return try? CallAvailabilityWire.instant(announcement, .at)
    }
}

/// `call-availability:cleared` — éteint à la main, ou le statut ne m'est plus servi : il disparaît.
public struct CallAvailabilityCleared: Decodable, Sendable, Equatable {
    public let userId: String
    public let reason: CallAvailabilityClearedReason?

    public init(userId: String, reason: CallAvailabilityClearedReason? = nil) {
        self.userId = userId
        self.reason = reason
    }

    private enum CodingKeys: String, CodingKey { case userId, reason }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let raw = (try? c.decodeIfPresent(String.self, forKey: .reason)) ?? nil
        self.init(userId: try CallAvailabilityWire.userId(c, .userId),
                  reason: raw.flatMap(CallAvailabilityClearedReason.init(rawValue:)))
    }
}

/// `GET /relations/call-availability` — les statuts servis à moi. Un élément illisible est écarté.
public struct CallAvailabilitySnapshot: Decodable, Sendable, Equatable {
    public let items: [CallAvailabilityState]

    public init(items: [CallAvailabilityState]) {
        self.items = items
    }

    private enum CodingKeys: String, CodingKey { case items }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let lenient = (try? c.decodeIfPresent([Lenient].self, forKey: .items)) ?? nil
        items = (lenient ?? []).compactMap(\.value)
    }

    private struct Lenient: Decodable {
        let value: CallAvailabilityState?

        init(from decoder: Decoder) throws {
            value = try? CallAvailabilityState(from: decoder)
        }
    }
}

/// `callAvailabilitySetSchema` — strict : la durée fermée et le fuseau IANA de l'appareil, rien d'autre.
public struct CallAvailabilitySet: Encodable, Sendable, Equatable {
    public let duration: CallAvailabilityDuration
    public let timezone: String

    public init(duration: CallAvailabilityDuration, timezone: String) {
        self.duration = duration
        self.timezone = timezone
    }

    private enum CodingKeys: String, CodingKey {
        case duration = "until"
        case timezone
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(duration.rawValue, forKey: .duration)
        try c.encode(timezone, forKey: .timezone)
    }
}

/// Une fenêtre de disponibilité : depuis quand, jusqu'à quand.
public struct CallAvailabilityWindow: Sendable, Equatable {
    public let since: Date
    public let until: Date

    public init(since: Date, until: Date) {
        self.since = since
        self.until = until
    }

    public func isOpen(at instant: Date) -> Bool {
        instant < until
    }
}

/// `CallAvailabilitySetAck` — `recorded: false` quand un statut était déjà posé (seule sa fin est remplacée, rien
/// n'est réannoncé) ; `servedCount`, le nombre de personnes qui le voient.
public struct CallAvailabilitySetAck: Decodable, Sendable, Equatable {
    public let recorded: Bool
    public let since: Date
    public let until: Date
    public let servedCount: Int

    public init(recorded: Bool, since: Date, until: Date, servedCount: Int) {
        self.recorded = recorded
        self.since = since
        self.until = until
        self.servedCount = servedCount
    }

    public var window: CallAvailabilityWindow { CallAvailabilityWindow(since: since, until: until) }

    private enum CodingKeys: String, CodingKey { case recorded, since, availableUntil, servedCount }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(recorded: (try? c.decodeIfPresent(Bool.self, forKey: .recorded)) ?? true,
                  since: try CallAvailabilityWire.instant(c, .since),
                  until: try CallAvailabilityWire.instant(c, .availableUntil),
                  servedCount: (try? c.decodeIfPresent(Int.self, forKey: .servedCount)) ?? 0)
    }
}

/// `GET /me/call-availability` — MON statut, relu sur chacun de mes appareils. `window` vaut `nil` quand je ne suis pas
/// dispo, ou quand la réponse est illisible.
public struct CallAvailabilityMine: Decodable, Sendable, Equatable {
    public let window: CallAvailabilityWindow?

    public init(window: CallAvailabilityWindow?) {
        self.window = window
    }

    private enum CodingKeys: String, CodingKey { case available, since, availableUntil }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard (try? c.decodeIfPresent(Bool.self, forKey: .available)) == true,
              let since = try? CallAvailabilityWire.instant(c, .since),
              let until = try? CallAvailabilityWire.instant(c, .availableUntil) else {
            self.init(window: nil)
            return
        }
        self.init(window: CallAvailabilityWindow(since: since, until: until))
    }
}

/// Ce que la passerelle a répondu à une pose.
public enum CallAvailabilitySetOutcome: Sendable, Equatable {
    case set(CallAvailabilitySetAck)
    /// 400 (corps ou fuseau illisible) : cette pose ne sera jamais acceptée.
    case rejected
    /// 503 `CALL_AVAILABILITY_BUSY` : à rejouer.
    case busy
    /// Hors ligne ou erreur serveur.
    case failed
}

/// Ce que la passerelle a répondu à une extinction.
public enum CallAvailabilityClearOutcome: Sendable, Equatable {
    /// `cleared: false` quand aucun statut n'était posé.
    case cleared(Bool)
    case busy
    case failed
}

/// `CallAvailabilityPersonSettings` — `isShared` (clé `shared`) : cette personne voit-elle quand je suis dispo ? Vrai
/// par défaut dès Ami ; jamais verrouillé.
public struct CallAvailabilityPersonSettings: Codable, Sendable, Equatable {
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
        isShared = (try? c.decodeIfPresent(Bool.self, forKey: .isShared)) ?? true
    }
}

/// `callAvailabilityPersonSettingsUpdateSchema` — strict : `{shared}` et rien d'autre.
public struct CallAvailabilityPersonSettingsUpdate: Encodable, Sendable, Equatable {
    public let isShared: Bool

    public init(isShared: Bool) {
        self.isShared = isShared
    }

    private enum CodingKeys: String, CodingKey {
        case isShared = "shared"
    }
}

/// Les lectures du fil : un instant illisible ou un identifiant vide ⇒ refusé.
enum CallAvailabilityWire {
    static func instant<Key: CodingKey>(_ c: KeyedDecodingContainer<Key>, _ key: Key) throws -> Date {
        guard let date = WireDate.date(from: try c.decode(String.self, forKey: key)) else {
            throw DecodingError.dataCorruptedError(forKey: key, in: c, debugDescription: "instant illisible")
        }
        return date
    }

    static func userId<Key: CodingKey>(_ c: KeyedDecodingContainer<Key>, _ key: Key) throws -> String {
        let userId = try c.decode(String.self, forKey: key).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: key, in: c, debugDescription: "userId vide")
        }
        return userId
    }
}
