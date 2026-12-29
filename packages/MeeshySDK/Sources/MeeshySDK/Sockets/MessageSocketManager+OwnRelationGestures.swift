import Combine
import Foundation

// Mes gestes de relation faits sur un AUTRE de mes appareils (#19366) : un lien baissé, une personne bloquée ou
// débloquée, annoncés à ma seule room. L'autre personne n'en sait rien (RG-07).

/// `relation:level-lowered` : les deux niveaux sont ceux que la passerelle SERT, un client les recopie tels quels. Ni le
/// délai avant une nouvelle montée, ni l'accord de l'autre ne voyagent.
public struct RelationLevelLoweredEvent: Decodable, Sendable, Equatable {
    public let userId: String
    public let grantedByMe: RelationLevel
    public let effectiveLevel: RelationLevel

    public init(userId: String, grantedByMe: RelationLevel, effectiveLevel: RelationLevel) {
        self.userId = userId
        self.grantedByMe = grantedByMe
        self.effectiveLevel = effectiveLevel
    }

    private enum CodingKeys: String, CodingKey { case userId, grantedByMe, effectiveLevel }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        userId = try c.decode(String.self, forKey: .userId)
        grantedByMe = RelationLevel(wire: try c.decode(String.self, forKey: .grantedByMe))
        effectiveLevel = RelationLevel(wire: try c.decode(String.self, forKey: .effectiveLevel))
    }
}

/// `user:blocked-by-me` / `user:unblocked-by-me`.
struct UserBlockedByMeEvent: Decodable, Sendable, Equatable {
    let userId: String
}

/// Ce qu'un autre de mes appareils vient de faire d'une relation.
public enum OwnRelationGesture: Sendable, Equatable {
    case lowered(RelationLevelLoweredEvent)
    case blocked(userId: String)
    case unblocked(userId: String)
}

public extension Notification.Name {
    /// L'objet de la notification est un `OwnRelationGesture`.
    static let ownRelationGesture = Notification.Name("me.meeshy.ownRelationGesture")
}

public extension RelationEvents {
    static var ownGestures: AnyPublisher<OwnRelationGesture, Never> {
        publisher(.ownRelationGesture)
    }
}

extension MessageSocketRoutes {

    static func ownRelationGestures(_ m: MessageSocketManager) -> [SocketInboundRoute] {
        [
            m.route(.relationLevelLowered, RelationLevelLoweredEvent.self) { _, event in announce(.lowered(event)) },
            m.route(.userBlockedByMe, UserBlockedByMeEvent.self) { _, event in announce(.blocked(userId: event.userId)) },
            m.route(.userUnblockedByMe, UserBlockedByMeEvent.self) { _, event in announce(.unblocked(userId: event.userId)) },
        ]
    }

    private static func announce(_ gesture: OwnRelationGesture) {
        NotificationCenter.default.post(name: .ownRelationGesture, object: gesture)
    }
}
