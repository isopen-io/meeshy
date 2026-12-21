import Foundation

/// Où se garde la position qu'on me partage entre deux lancements (#24912) : un magasin CHIFFRÉ, vidé à la déconnexion.
/// `SharedLocationsLive` lui remet l'état entier à chaque changement et ne relit que ce qui n'a pas passé son échéance.
public protocol SharedLocationsKeeping: Sendable {
    func kept() async -> [SharedLocationKept]
    func keep(_ entries: [SharedLocationKept]) async
    /// Les derniers points des partages terminés (#24976), gardés à part : leur durée n'est pas celle d'un partage.
    func keptLastSeen() async -> [SharedLocationKept]
    func keepLastSeen(_ entries: [SharedLocationKept]) async
}

public extension SharedLocationsKeeping {
    func keptLastSeen() async -> [SharedLocationKept] { [] }
    func keepLastSeen(_ entries: [SharedLocationKept]) async {}
}

/// Une position gardée telle que servie, avec son échéance : rien n'y est plus précis que ce qui a été reçu, et rien ne
/// la fait vivre au-delà de `deadline`.
public struct SharedLocationKept: Codable, Sendable, Equatable, CacheIdentifiable {
    public let id: String
    let latitude: Double
    let longitude: Double
    let precision: String
    let radiusMeters: Double
    let updatedAt: Date
    public let deadline: Date
    let circle: String?
    let motion: String?
    let arrivesAt: Date?
    let remainingMeters: Int?

    public init(userId: String, entry: SharedLocationEntry) {
        self.id = userId
        self.latitude = entry.latitude
        self.longitude = entry.longitude
        self.precision = entry.precision.rawValue
        self.radiusMeters = entry.radiusMeters
        self.updatedAt = entry.updatedAt
        self.deadline = entry.deadline
        self.circle = entry.circle?.rawValue
        self.motion = entry.motion?.rawValue
        self.arrivesAt = entry.arrival?.arrivesAt
        self.remainingMeters = entry.arrival?.remainingMeters
    }

    /// La position à servir ; `nil` quand une valeur gardée n'est plus lisible par cette version.
    public var entry: SharedLocationEntry? {
        guard let precision = SharedLocationPrecision(rawValue: precision) else { return nil }
        let arrival = arrivesAt.flatMap { at in remainingMeters.flatMap { SharedLocationArrival(arrivesAt: at, remainingMeters: $0) } }
        return SharedLocationEntry(
            latitude: latitude, longitude: longitude, precision: precision, radiusMeters: radiusMeters,
            updatedAt: updatedAt, deadline: deadline, circle: circle.flatMap(RelationLevel.init(rawValue:)),
            motion: motion.flatMap(SharedLocationMotion.init(rawValue:)), arrival: arrival
        )
    }
}
