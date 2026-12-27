import Foundation

/// L'identité publique d'une personne de mes liens, servie avec eux par `GET /relations?expand=identity` (#26653).
/// Jamais une présence : quatre champs, ceux de la passerelle.
public struct RelationIdentity: Equatable, Sendable {
    public let userId: String
    public let username: String
    public let displayName: String?
    public let avatar: String?
    public let avatarRing: ServedProfileDecorItem?

    public init(
        userId: String, username: String, displayName: String? = nil, avatar: String? = nil,
        avatarRing: ServedProfileDecorItem? = nil
    ) {
        self.userId = userId
        self.username = username
        self.displayName = displayName
        self.avatar = avatar
        self.avatarRing = avatarRing
    }
}

/// Un lien dont seule l'identité jointe compte ici ; `identity` vaut `nil` chez une passerelle antérieure, ou pour un
/// compte qui n'est plus lisible.
struct RelationIdentityLine: Decodable, Sendable {
    let identity: RelationIdentity?

    private enum CodingKeys: String, CodingKey { case userId, identity }

    private struct Served: Decodable {
        let username: String
        let displayName: String?
        let avatar: String?
        let avatarRing: ServedProfileDecorItem?

        private enum CodingKeys: String, CodingKey { case username, displayName, avatar, avatarRing }

        init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            username = try container.decode(String.self, forKey: .username)
            displayName = try container.decodeIfPresent(String.self, forKey: .displayName)
            avatar = try container.decodeIfPresent(String.self, forKey: .avatar)
            avatarRing = try? container.decodeIfPresent(ServedProfileDecorItem.self, forKey: .avatarRing)
        }
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try container.decode(String.self, forKey: .userId)
        let served = try? container.decodeIfPresent(Served.self, forKey: .identity)
        identity = served.map {
            RelationIdentity(userId: userId, username: $0.username, displayName: $0.displayName, avatar: $0.avatar,
                             avatarRing: $0.avatarRing)
        }
    }
}
