import Foundation

// L'HEURE LOCALE D'UN AMI (#18739, TEL-03) — la lecture Swift du contrat `packages/shared/types/local-time.ts`.
//
// « Il est 3 h 10 chez Awa » : l'appareil rapporte son fuseau IANA (`PUT /me/device/time-zone`), jamais une position ni
// un décalage brut ; chaque Ami, Proche ou Sang autorisé (`device.localTime`) lit le fuseau par
// `GET /relations/local-times` et le reçoit en direct (`local-time:updated` / `local-time:cleared`). Aucun push, jamais
// un message de conversation. Les charges DESCENDANTES tolèrent un champ inconnu et une annonce d'un genre inconnu
// (ignorée, l'état reste).

public enum LocalTimeContract {
    /// La longueur maximale d'un identifiant de fuseau (`localTimeStateSchema`).
    public static let maxTimeZoneLength = 64
}

/// `LOCAL_TIME_ANNOUNCEMENT_KINDS`.
public enum LocalTimeAnnouncementKind: String, Sendable, Equatable, CaseIterable {
    case changed
}

/// `LocalTimeAnnouncement` — ce qui fait défiler la SyncPill, jamais un message.
public struct LocalTimeAnnouncement: Sendable, Equatable {
    public let kind: LocalTimeAnnouncementKind
    public let at: Date

    public init(kind: LocalTimeAnnouncementKind, at: Date) {
        self.kind = kind
        self.at = at
    }
}

extension LocalTimeAnnouncement: Decodable {
    private enum CodingKeys: String, CodingKey { case kind, at }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let kind = LocalTimeAnnouncementKind(rawValue: try c.decode(String.self, forKey: .kind)) else {
            throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "annonce inconnue")
        }
        guard let at = WireDate.date(from: try c.decode(String.self, forKey: .at)) else {
            throw DecodingError.dataCorruptedError(forKey: .at, in: c, debugDescription: "instant illisible")
        }
        self.init(kind: kind, at: at)
    }
}

/// `LocalTimeState` — le fuseau IANA de `userId`, tel que la passerelle le range. Deux champs, et rien d'autre : c'est
/// aussi tout ce qui se range au repos.
public struct LocalTimeState: Sendable, Equatable, Codable {
    public let userId: String
    public let timeZone: String

    public init(userId: String, timeZone: String) {
        self.userId = userId
        self.timeZone = timeZone
    }

    private enum CodingKeys: String, CodingKey { case userId, timeZone }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try c.decode(String.self, forKey: .userId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "userId vide")
        }
        let timeZone = try c.decode(String.self, forKey: .timeZone).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !timeZone.isEmpty, timeZone.count <= LocalTimeContract.maxTimeZoneLength else {
            throw DecodingError.dataCorruptedError(forKey: .timeZone, in: c, debugDescription: "fuseau illisible")
        }
        self.init(userId: userId, timeZone: timeZone)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(userId, forKey: .userId)
        try c.encode(timeZone, forKey: .timeZone)
    }
}

/// `local-time:updated` — l'état servi, et l'annonce pour la SyncPill. Sans annonce : une mise à jour silencieuse.
public struct LocalTimeUpdated: Decodable, Sendable, Equatable {
    public let userId: String
    public let state: LocalTimeState
    public let announcement: LocalTimeAnnouncement?

    public init(userId: String, state: LocalTimeState, announcement: LocalTimeAnnouncement? = nil) {
        self.userId = userId
        self.state = state
        self.announcement = announcement
    }

    private enum CodingKeys: String, CodingKey { case userId, state, announcement }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let state = try c.decode(LocalTimeState.self, forKey: .state)
        let userId = (try? c.decode(String.self, forKey: .userId)) ?? state.userId
        guard userId == state.userId else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "état d'une autre personne")
        }
        self.init(userId: userId, state: state,
                  announcement: (try? c.decodeIfPresent(LocalTimeAnnouncement.self, forKey: .announcement)) ?? nil)
    }
}

/// `local-time:cleared` — le fuseau ne m'est plus servi : l'heure disparaît.
public struct LocalTimeCleared: Decodable, Sendable, Equatable {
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

/// `GET /relations/local-times` — les fuseaux servis à moi. Un élément illisible est écarté.
public struct LocalTimeSnapshot: Decodable, Sendable, Equatable {
    public let items: [LocalTimeState]

    public init(items: [LocalTimeState]) {
        self.items = items
    }

    private enum CodingKeys: String, CodingKey { case items }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let lenient = (try? c.decodeIfPresent([Lenient].self, forKey: .items)) ?? nil
        items = (lenient ?? []).compactMap(\.value)
    }

    private struct Lenient: Decodable {
        let value: LocalTimeState?

        init(from decoder: Decoder) throws {
            value = try? LocalTimeState(from: decoder)
        }
    }
}

/// `localTimeReportSchema` — strict : `{timeZone}`, aucune position, aucun décalage.
public struct LocalTimeReport: Encodable, Sendable, Equatable {
    public let timeZone: String

    public init(timeZone: String) {
        self.timeZone = timeZone
    }
}

/// Ce que la passerelle a répondu au rapport (`LocalTimeAck`).
public enum LocalTimeReportOutcome: Sendable, Equatable {
    /// Le fuseau est rangé, sous sa forme canonique.
    case stored(timeZone: String)
    /// Hors ligne ou refusé : le rapport est à refaire.
    case failed
}

/// `LocalTimeEmitterSettings` — partager mon heure locale avec mes Amis (couper = personne ne la voit).
public struct LocalTimeEmitterSettings: Codable, Sendable, Equatable {
    public let sharingEnabled: Bool

    public init(sharingEnabled: Bool) {
        self.sharingEnabled = sharingEnabled
    }
}

/// Les fonctions PURES du fuseau, miroir de `packages/shared/utils/local-time.ts` : son décalage à un instant, et la
/// seule question que l'interface pose — « son heure diffère-t-elle de la mienne MAINTENANT ? ». Un fuseau illisible ne
/// diffère jamais : il n'y a rien à afficher.
public enum LocalTimeZones {

    /// Le décalage du fuseau sur UTC à `instant`, en secondes ; `nil` s'il est illisible (`timeZoneOffsetMinutes`).
    public static func offsetSeconds(of identifier: String, at instant: Date) -> Int? {
        timeZone(identifier)?.secondsFromGMT(for: instant)
    }

    /// L'heure de l'autre s'affiche-t-elle ? Seulement quand les deux décalages sont lisibles et différents à `instant`
    /// (`timeZonesDiffer`).
    public static func differ(mine: String, theirs: String, at instant: Date) -> Bool {
        guard let a = offsetSeconds(of: mine, at: instant), let b = offsetSeconds(of: theirs, at: instant) else { return false }
        return a != b
    }

    /// Le fuseau lisible, ou `nil` : vide, trop long, ou inconnu du système.
    public static func timeZone(_ identifier: String) -> TimeZone? {
        guard !identifier.isEmpty, identifier.count <= LocalTimeContract.maxTimeZoneLength else { return nil }
        return TimeZone(identifier: identifier)
    }

    /// La ville d'un fuseau : le dernier segment de l'identifiant, `_` rendu en espace (`America/New_York` → « New York »).
    public static func city(of identifier: String) -> String {
        let last = identifier.split(separator: "/").last.map(String.init) ?? identifier
        return last.replacingOccurrences(of: "_", with: " ")
    }

    /// Le décalage dit à la façon des réglages : « UTC+9 », « UTC+5:30 », « UTC−3 », « UTC ».
    public static func offsetLabel(seconds: Int) -> String {
        guard seconds != 0 else { return "UTC" }
        let sign = seconds > 0 ? "+" : "\u{2212}"
        let magnitude = abs(seconds) / 60
        let hours = magnitude / 60
        let minutes = magnitude % 60
        let body = minutes == 0 ? "\(hours)" : "\(hours):" + String(format: "%02d", minutes)
        return "UTC" + sign + body
    }
}
