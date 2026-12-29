import Foundation

/// **La fenêtre d'un lieu partagé EN DIRECT** (#24831) : un message de lieu qui porte cette valeur est la carte d'un
/// partage de position en direct. La passerelle la range dans `metadata.liveLocation` et écrit SEULE l'échéance
/// (#24830) ; avant son accusé, une bulle optimiste n'a que la durée demandée.
///
/// Les dates voyagent en chaînes ISO, telles que la passerelle les sert : une forme que le cache relit sans dépendre
/// de la stratégie de dates de son encodeur.
public struct SharedPlaceLive: Codable, Equatable, Hashable, Sendable {
    /// Le plafond de la passerelle (`MESSAGE_LIVE_LOCATION_MAX_MINUTES`).
    public static let maxMinutes = 480

    public let durationMinutes: Int
    public let startedAt: String?
    public let expiresAt: String?

    public init(durationMinutes: Int, startedAt: String? = nil, expiresAt: String? = nil) {
        self.durationMinutes = min(max(durationMinutes, 1), Self.maxMinutes)
        self.startedAt = startedAt
        self.expiresAt = expiresAt
    }

    /// L'échéance servie, sinon celle que la durée annonce depuis l'envoi (bulle optimiste, ancienne charge).
    public func expiry(sentAt: Date) -> Date {
        expiresAt.flatMap(Self.parse) ?? sentAt.addingTimeInterval(TimeInterval(durationMinutes) * 60)
    }

    /// En direct jusqu'à l'échéance, terminé ensuite.
    public func state(sentAt: Date, now: Date) -> SharedPlaceLiveState {
        let until = expiry(sentAt: sentAt)
        return now < until ? .live(until: until) : .ended
    }

    static func parse(_ text: String) -> Date? {
        WireDate.date(from: text)
    }
}

/// Ce qu'une carte en direct dit d'elle-même.
public enum SharedPlaceLiveState: Equatable, Sendable {
    case live(until: Date)
    case ended
}

/// Pourquoi un lieu servi sans la fiche de son message n'est pas dit fixe (#26614).
public enum SharedPlaceHint: String, Codable, Hashable, Sendable {
    /// La passerelle le dit en direct, sans en donner la fenêtre.
    case live
    /// La charge ne dit rien : `message:new` d'une passerelle d'avant `locationKind`.
    case unread
}

public extension SharedPlace {
    /// Un lieu que rien ne donne pour la carte d'un partage en direct, même finie.
    var isFixed: Bool { live == nil && hint == nil }

    /// Le même lieu, marqué de ce que la charge n'a pas dit de lui.
    func withHint(_ hint: SharedPlaceHint?) -> SharedPlace {
        SharedPlace(latitude: latitude, longitude: longitude, name: name, address: address, category: category, id: id,
                    live: live, hint: hint)
    }

    /// Le même lieu, porteur de la fenêtre d'un partage en direct.
    func withLive(_ live: SharedPlaceLive?) -> SharedPlace {
        SharedPlace(latitude: latitude, longitude: longitude, name: name, address: address, category: category, id: id,
                    live: live)
    }
}
