import Foundation
#if canImport(ActivityKit)
import ActivityKit
#endif

/// **Ce que l'Activité en direct de l'arrivée d'un Proche montre** (#24881, moitié iOS de #24709).
///
/// Un Proche me partage sa position « jusqu'à l'arrivée », en précision exacte : son heure d'arrivée et la distance qui
/// lui reste vivent dans l'îlot et sur l'écran verrouillé. Compilé dans les DEUX cibles (`project.yml`) : l'app
/// l'ouvre, la passerelle la met à jour app suspendue (`SharedLocationArrivalLiveActivityState`,
/// `packages/shared/types/shared-location-live-activity.ts`), l'extension de widgets la peint.
///
/// Les champs ont les noms et les types EXACTS de la charge APNs : ActivityKit remplace l'état entier par celui qu'il
/// décode, et jette en silence un état qu'il ne sait pas lire. Des entiers, jamais une `Date` (son décodeur par défaut
/// lirait des secondes depuis 2001). Tous optionnels : `event: end` ne porte que `endedAt`. Aucune coordonnée.
nonisolated struct SharedLocationArrivalActivityState: Codable, Hashable, Sendable {
    /// L'heure d'arrivée, en secondes depuis 1970.
    var arrivesAtUnix: Int?
    /// Les mètres qui restent jusqu'à la destination.
    var remainingMeters: Int?
    /// Posé par la passerelle quand l'arrivée n'est plus servie (arrivé, précision baissée, partage fini).
    var endedAt: String?

    init(arrivesAtUnix: Int? = nil, remainingMeters: Int? = nil, endedAt: String? = nil) {
        self.arrivesAtUnix = arrivesAtUnix
        self.remainingMeters = remainingMeters
        self.endedAt = endedAt
    }

    /// L'heure d'arrivée à montrer ; `nil` une fois l'Activité close.
    var arrivesAt: Date? {
        guard endedAt == nil, let arrivesAtUnix else { return nil }
        return Date(timeIntervalSince1970: TimeInterval(arrivesAtUnix))
    }
}

#if canImport(ActivityKit)
/// Qui arrive : fixé à l'ouverture. Un autre Proche ouvre une autre Activité.
@available(iOS 16.1, *)
nonisolated struct SharedLocationArrivalActivityAttributes: ActivityAttributes, Sendable {
    typealias ContentState = SharedLocationArrivalActivityState

    var sharerId: String
    var name: String
    var initials: String
    var accentHex: String
    /// Le pseudo de la vitrine qu'un appui ouvre ; `nil` : l'Activité ouvre l'app.
    var username: String?
}
#endif
