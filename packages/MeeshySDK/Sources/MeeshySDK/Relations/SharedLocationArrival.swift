import Foundation

/// `SharedLocationServedArrival` (#24706) : dans combien de temps la personne arrive, et à quelle distance elle est
/// encore, calculés sur SON appareil vers une destination qui ne voyage jamais. ADDITIF : servi au seul lecteur en
/// précision exacte (un temps d'arrivée qui bouge trahirait le rythme que la maille d'un flou cache).
public struct SharedLocationArrival: Sendable, Equatable {
    /// `SHARED_LOCATION_ARRIVAL_DISTANCE_MAX_METERS` : au-delà, la distance servie n'a plus de sens.
    public static let maxRemainingMeters = 20_037_000
    /// Comme le mouvement : une position de cinq minutes ou plus ne confirme plus l'heure qu'elle porte.
    public static let freshFor: TimeInterval = 5 * 60

    public let arrivesAt: Date
    public let remainingMeters: Int

    public init?(arrivesAt: Date, remainingMeters: Int) {
        guard (0...Self.maxRemainingMeters).contains(remainingMeters) else { return nil }
        self.arrivesAt = arrivesAt
        self.remainingMeters = remainingMeters
    }

    /// Ce qui se montre maintenant : rien dès que la position qui la porte a cinq minutes ; la minute entamée compte,
    /// et l'heure passée se dit « Arrive » (zéro), jamais un temps négatif.
    public func shown(updatedAt: Date, now: Date) -> SharedLocationShownArrival? {
        guard now.timeIntervalSince(updatedAt) < Self.freshFor else { return nil }
        let minutes = max(0, Int((arrivesAt.timeIntervalSince(now) / 60).rounded(.up)))
        return SharedLocationShownArrival(minutes: minutes, meters: remainingMeters)
    }
}

/// L'arrivée telle qu'elle se dit : des minutes entières (zéro : « Arrive ») et les mètres servis.
public struct SharedLocationShownArrival: Sendable, Equatable {
    public let minutes: Int
    public let meters: Int

    public init(minutes: Int, meters: Int) {
        self.minutes = minutes
        self.meters = meters
    }
}

extension SharedLocationArrival: Decodable {
    private enum CodingKeys: String, CodingKey { case arrivesAt, remainingMeters }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let arrivesAt = WireDate.date(from: try c.decode(String.self, forKey: .arrivesAt)),
              let arrival = SharedLocationArrival(arrivesAt: arrivesAt, remainingMeters: try c.decode(Int.self, forKey: .remainingMeters)) else {
            throw DecodingError.dataCorruptedError(forKey: .remainingMeters, in: c, debugDescription: "arrivée illisible")
        }
        self = arrival
    }
}
