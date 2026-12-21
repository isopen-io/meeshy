import Foundation

/// LA DERNIÈRE POSITION D'UN PARTAGE TERMINÉ (#24976, décision du porteur sur #24954).
///
/// Quand un ami arrête de me partager sa position, ou que son partage arrive à son terme, son dernier point SERVI reste
/// sur ma carte : à la précision reçue, jamais plus fine, daté de son propre instant. Seul mon appareil le garde, pendant
/// `keptFor` (la politique du cache local, que les conditions d'utilisation nomment) ; la passerelle ne garde rien.
///
/// Il ne se montre jamais pour une personne en mode fantôme, ni pour qui n'est plus un ami, ni quand une position plus
/// récente existe (en direct, ou une réponse à « Tu es où ? »).
public enum SharedLocationLastSeen {

    public static var keptFor: TimeInterval { CachePolicy.lastSharedLocations.ttl }

    /// Le point qui reste d'un partage terminé : ni mouvement ni arrivée, et il s'éteint `keptFor` après son instant.
    public static func trace(of entry: SharedLocationEntry) -> SharedLocationEntry {
        SharedLocationEntry(
            latitude: entry.latitude, longitude: entry.longitude, precision: entry.precision,
            radiusMeters: entry.radiusMeters, updatedAt: entry.updatedAt,
            deadline: entry.updatedAt.addingTimeInterval(keptFor), circle: entry.circle
        )
    }

    /// Les points encore dans leur durée, de personnes que l'appareil peut encore montrer, en positions connues.
    public static func shown(_ traces: [String: SharedLocationEntry], at instant: Date,
                             keeping mayKeep: (String) -> Bool) -> [LocationKnownPosition] {
        traces
            .filter { $0.value.deadline > instant && mayKeep($0.key) }
            .map { LocationKnownPosition(userId: $0.key, latitude: $0.value.latitude, longitude: $0.value.longitude,
                                         accuracy: $0.value.radiusMeters, at: $0.value.updatedAt) }
    }

    /// Une position par personne : la plus récente gagne.
    public static func latest(_ positions: [LocationKnownPosition]) -> [LocationKnownPosition] {
        Dictionary(positions.map { ($0.userId, $0) }, uniquingKeysWith: { $0.at >= $1.at ? $0 : $1 })
            .values
            .sorted { $0.userId < $1.userId }
    }
}
