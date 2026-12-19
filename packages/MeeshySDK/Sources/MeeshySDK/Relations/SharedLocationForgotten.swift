import Foundation

/// `location:share-forgotten`, et chaque élément `forgotten[]` de `GET /relations/locations?include=forgotten` (#24979).
///
/// Ce que je savais de la position de cette personne jusqu'à `at` ne vaut plus : elle est passée en fantôme, ou l'un de
/// nous a bloqué l'autre ou baissé son cercle. Le dernier point d'un partage terminé et la dernière position connue
/// datés d'au plus `at` s'effacent ; une position servie APRÈS ne l'est pas, elle vient d'un nouveau partage.
public struct SharedLocationForgotten: Decodable, Sendable, Equatable {
    public let userId: String
    public let at: Date

    public init(userId: String, at: Date) {
        self.userId = userId
        self.at = at
    }

    private enum CodingKeys: String, CodingKey { case userId, at }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try c.decode(String.self, forKey: .userId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty, let at = WireDate.date(from: try c.decode(String.self, forKey: .at)) else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "oubli illisible")
        }
        self.init(userId: userId, at: at)
    }

    /// Ce qui date d'au plus l'oubli le plus récent de la personne est oublié.
    public static func covers(_ forgotten: [String: Date], userId: String, at date: Date) -> Bool {
        guard let limit = forgotten[userId] else { return false }
        return date <= limit
    }
}
