import Combine
import Foundation

// « Épie la conversation » (#26257) : quelqu'un en regarde le contenu SANS l'ouvrir. Des noms à part de `viewing:*` :
// une version qui ne les connaît pas les ignore, au lieu d'afficher « est dans la conversation ».

/// `peeking:start` / `peeking:stop` reçus (`PeekingEvent`, `packages/shared/types/socketio-events/presence.ts`).
/// `peeking:start` se répète : c'est un renouvellement. `peeking:stop` peut nommer quelqu'un jamais montré.
public struct ConversationPeekingChange: Decodable, Sendable, Equatable {
    public let userId: String
    public let conversationId: String

    public init(userId: String, conversationId: String) {
        self.userId = userId
        self.conversationId = conversationId
    }
}

/// `peeking:snapshot` — la liste COMPLÈTE de qui épie cette conversation, une fois par conversation épiée juste après
/// l'authentification ; jamais vide.
public struct ConversationPeekingSnapshot: Decodable, Sendable, Equatable {
    public let conversationId: String
    public let userIds: [String]

    public init(conversationId: String, userIds: [String]) {
        self.conversationId = conversationId
        self.userIds = userIds
    }
}

/// Les trois événements serveur sur UN canal : leur ordre relatif compte. Le début d'une session socket se lit sur
/// `conversationViewing` (`.sessionStarted`), que l'état de l'épiage écoute aussi.
public enum ConversationPeekingEvent: Sendable, Equatable {
    case started(ConversationPeekingChange)
    case stopped(ConversationPeekingChange)
    case snapshot(ConversationPeekingSnapshot)
}

/// Émission de `peeking:start` / `peeking:stop`. L'orchestration — QUAND émettre, à quel pas renouveler — reste côté app.
public protocol ConversationPeekingEmitting: AnyObject {
    func emitPeekingStart(conversationId: String)
    func emitPeekingStop(conversationId: String)
}

/// L'émetteur branché sur le socket de messages. Un type à lui : `MessageSocketManager` n'a pas à grossir d'un domaine de
/// plus.
public final class ConversationPeekingEmitter: ConversationPeekingEmitting, Sendable {
    public static let shared = ConversationPeekingEmitter()

    private let manager: MessageSocketManager

    public init(manager: MessageSocketManager = .shared) {
        self.manager = manager
    }

    /// Perdue si le socket n'est pas connecté : l'app la ré-émet à la connexion suivante.
    public func emitPeekingStart(conversationId: String) {
        manager.emitActivitySignal("peeking:start", conversationId: conversationId)
    }

    public func emitPeekingStop(conversationId: String) {
        manager.emitActivitySignal("peeking:stop", conversationId: conversationId)
    }
}

extension MessageSocketRoutes {
    static func peeking(_ manager: MessageSocketManager) -> [SocketInboundRoute] {
        [
            manager.route(.peekingStart, ConversationPeekingChange.self) { $0.conversationPeeking.send(.started($1)) },
            manager.route(.peekingStop, ConversationPeekingChange.self) { $0.conversationPeeking.send(.stopped($1)) },
            manager.route(.peekingSnapshot, ConversationPeekingSnapshot.self) { $0.conversationPeeking.send(.snapshot($1)) },
        ]
    }
}
