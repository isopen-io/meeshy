import Foundation
import MeeshySDK

/// **Qui partage sa position en direct dans cette conversation**, vu par moi (#23887).
///
/// La socket tient `activeLiveLocations` à jour ; cette loi dit ce qui s'en montre. Mon propre partage n'y est pas (il a
/// son bandeau, #23886), une session échue non plus (l'arrêt peut se perdre avec la socket), et rien ne se montre dans
/// une conversation chiffrée de bout en bout, où la passerelle refuse le direct.
enum LiveLocationPeers {
    /// Au-delà, le dernier point ne dit plus où la personne est : un appareil immobile publie encore toutes les deux
    /// minutes (`SharedLocationUpdateGate`), son silence dit qu'il ne publie plus.
    static let staleAfter: TimeInterval = 5 * 60

    static func visible(_ sessions: [ActiveLiveLocation], me: String?, isEndToEnd: Bool,
                        now: Date) -> [ActiveLiveLocation] {
        guard !isEndToEnd else { return [] }
        return sessions
            .filter { $0.userId != me && $0.expiresAt > now }
            .sorted { ($0.startedAt, $0.userId) < ($1.startedAt, $1.userId) }
    }

    static func isStale(_ session: ActiveLiveLocation, now: Date) -> Bool {
        now.timeIntervalSince(session.lastUpdated) > staleAfter
    }

    /// L'épingle de la carte : celle des positions partagées, pour que la carte se lise partout de la même façon.
    static func pin(_ session: ActiveLiveLocation) -> SharedLocationPin {
        SharedLocationPin(
            id: session.userId,
            latitude: session.latitude,
            longitude: session.longitude,
            radiusMeters: 0,
            precision: .exact,
            name: session.username,
            initials: SharedLocationsMapViewModel.initials(of: session.username),
            presence: nil,
            deadline: session.expiresAt,
            updatedAt: session.lastUpdated
        )
    }

    /// L'identité de la mise au point de la carte : elle ne change que quand les PERSONNES changent, jamais à chaque
    /// point — la carte ne saute pas sous le doigt.
    static func focusToken(_ sessions: [ActiveLiveLocation]) -> Int {
        sessions.map(\.userId).sorted().joined(separator: ",").hashValue
    }
}

enum LiveLocationPeersCopy {
    static func pill(names: [String]) -> String? {
        switch names.count {
        case 0: return nil
        case 1:
            return String(format: String(localized: "location.live.peers.one",
                                         defaultValue: "%@ partage sa position en direct", bundle: .main), names[0])
        default:
            return String(format: String(localized: "location.live.peers.many",
                                         defaultValue: "%d personnes partagent leur position en direct", bundle: .main),
                          names.count)
        }
    }

    static var pillHint: String {
        String(localized: "location.live.peers.hint", defaultValue: "Ouvre la carte", bundle: .main)
    }

    static var mapTitle: String {
        String(localized: "location.live.peers.title", defaultValue: "Positions en direct", bundle: .main)
    }

    static var close: String {
        String(localized: "common.close", defaultValue: "Fermer", bundle: .main)
    }

    static func freshness(of session: ActiveLiveLocation, now: Date, locale: Locale = .current) -> String {
        let formatter = RelativeDateTimeFormatter()
        formatter.locale = locale
        formatter.unitsStyle = .short
        let ago = formatter.localizedString(for: min(session.lastUpdated, now), relativeTo: now)
        let format = LiveLocationPeers.isStale(session, now: now)
            ? String(localized: "location.live.peers.stale", defaultValue: "Position ancienne · %@", bundle: .main)
            : String(localized: "location.live.peers.updated", defaultValue: "Mise à jour %@", bundle: .main)
        return String(format: format, ago)
    }
}
