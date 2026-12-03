import Foundation

// LA DISTANCE D'UN SANG (#18752, PRX-01) — la lecture Swift du contrat `packages/shared/types/blood-distance.ts`.
//
// « à 3,2 km » dans l'en-tête d'un direct, la fiche et le profil. Le SERVEUR la calcule depuis les deux positions déjà
// partagées et l'ARRONDIT (`servedBloodDistance`) : le client ne recalcule rien, il lit `meters` et `bucket`. Chaque
// lecteur autorisé lit `GET /relations/distances` et reçoit `blood-distance:updated` / `blood-distance:cleared` dans sa
// room. Aucun push, aucune annonce : une distance n'est pas un événement. Un état porte `expiresAt` : passé ce délai, il
// ne s'affiche plus. Les paliers sont un ensemble FERMÉ : à la descente, un état dont on ne connaît pas le palier est
// ignoré — et l'état tenu s'efface, rien de périmé ne reste affiché.

/// `BLOOD_DISTANCE_BUCKETS`. `near` : sous 100 m, sans chiffre ; `meters` : par 100 m sous le kilomètre ; `km` : au
/// dixième jusqu'à 10 km, au kilomètre entier au-delà.
public enum BloodDistanceBucket: String, Sendable, Equatable, CaseIterable, Codable {
    case near
    case meters
    case km
}

/// La distance ARRONDIE par le serveur : `meters` vaut 0 pour `near`.
public struct BloodDistanceValue: Sendable, Equatable, Codable {
    public let meters: Int
    public let bucket: BloodDistanceBucket

    public init(meters: Int, bucket: BloodDistanceBucket) {
        self.meters = meters
        self.bucket = bucket
    }

    private enum CodingKeys: String, CodingKey { case meters, bucket }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let meters = try c.decode(Int.self, forKey: .meters)
        guard meters >= 0 else {
            throw DecodingError.dataCorruptedError(forKey: .meters, in: c, debugDescription: "distance négative")
        }
        guard let bucket = BloodDistanceBucket(rawValue: try c.decode(String.self, forKey: .bucket)) else {
            throw DecodingError.dataCorruptedError(forKey: .bucket, in: c, debugDescription: "palier inconnu")
        }
        self.init(meters: meters, bucket: bucket)
    }
}

/// `BloodDistanceState` — la distance servie à moi jusqu'à `userId`, l'âge de la plus ancienne des deux positions
/// (`measuredAt`) et sa fin (`expiresAt`). Quatre champs, et rien d'autre : c'est aussi tout ce qui se range au repos.
public struct BloodDistanceState: Sendable, Equatable, Codable {
    public let userId: String
    public let distance: BloodDistanceValue
    public let measuredAt: Date
    public let expiresAt: Date

    public init(userId: String, distance: BloodDistanceValue, measuredAt: Date, expiresAt: Date) {
        self.userId = userId
        self.distance = distance
        self.measuredAt = measuredAt
        self.expiresAt = expiresAt
    }

    /// Passé `expiresAt`, la distance ne s'affiche plus, même sans `blood-distance:cleared`.
    public func isExpired(at now: Date) -> Bool {
        now >= expiresAt
    }

    private enum CodingKeys: String, CodingKey { case userId, distance, measuredAt, expiresAt }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(userId: try BloodDistanceWire.userId(c, .userId),
                  distance: try c.decode(BloodDistanceValue.self, forKey: .distance),
                  measuredAt: try BloodDistanceWire.instant(c, .measuredAt),
                  expiresAt: try BloodDistanceWire.instant(c, .expiresAt))
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(userId, forKey: .userId)
        try c.encode(distance, forKey: .distance)
        try c.encode(WireDate.string(from: measuredAt), forKey: .measuredAt)
        try c.encode(WireDate.string(from: expiresAt), forKey: .expiresAt)
    }
}

/// `blood-distance:updated` — la distance servie au lecteur, qui REMPLACE la précédente. `state` vaut `nil` quand il est
/// illisible — palier inconnu de ce client (un serveur plus récent), instant illisible, état absent : l'état tenu
/// s'efface plutôt que de rester faux.
public struct BloodDistanceUpdated: Decodable, Sendable, Equatable {
    public let userId: String
    public let state: BloodDistanceState?

    public init(userId: String, state: BloodDistanceState?) {
        self.userId = userId
        self.state = state
    }

    private enum CodingKeys: String, CodingKey { case userId, state }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try BloodDistanceWire.userId(c, .userId)
        let state = (try? c.decodeIfPresent(BloodDistanceState.self, forKey: .state)) ?? nil
        if let state, state.userId != userId {
            throw DecodingError.dataCorruptedError(forKey: .state, in: c, debugDescription: "distance d'une autre personne")
        }
        self.init(userId: userId, state: state)
    }
}

/// `blood-distance:cleared` — la distance ne m'est plus servie : elle disparaît.
public struct BloodDistanceCleared: Decodable, Sendable, Equatable {
    public let userId: String

    public init(userId: String) {
        self.userId = userId
    }

    private enum CodingKeys: String, CodingKey { case userId }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(userId: try BloodDistanceWire.userId(c, .userId))
    }
}

/// `GET /relations/distances` — les distances servies à moi. Un élément illisible (palier inconnu compris) est écarté.
public struct BloodDistanceSnapshot: Decodable, Sendable, Equatable {
    public let items: [BloodDistanceState]

    public init(items: [BloodDistanceState]) {
        self.items = items
    }

    private enum CodingKeys: String, CodingKey { case items }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let lenient = (try? c.decodeIfPresent([Lenient].self, forKey: .items)) ?? nil
        items = (lenient ?? []).compactMap(\.value)
    }

    private struct Lenient: Decodable {
        let value: BloodDistanceState?

        init(from decoder: Decoder) throws {
            value = try? BloodDistanceState(from: decoder)
        }
    }
}

/// Un identifiant vide ou un instant illisible ⇒ refusé.
enum BloodDistanceWire {
    static func userId<Key: CodingKey>(_ c: KeyedDecodingContainer<Key>, _ key: Key) throws -> String {
        let userId = try c.decode(String.self, forKey: key).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: key, in: c, debugDescription: "userId vide")
        }
        return userId
    }

    static func instant<Key: CodingKey>(_ c: KeyedDecodingContainer<Key>, _ key: Key) throws -> Date {
        guard let date = WireDate.date(from: try c.decode(String.self, forKey: key)) else {
            throw DecodingError.dataCorruptedError(forKey: key, in: c, debugDescription: "instant illisible")
        }
        return date
    }
}
