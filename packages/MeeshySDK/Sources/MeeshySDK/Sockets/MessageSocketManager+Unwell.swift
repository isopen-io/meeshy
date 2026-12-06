import Combine
import Foundation

// « Je ne me sens pas bien » (#18749) sur la socket de messages : `unwell:declared` et `unwell:cleared`, dans la room
// `user:<Sang>` (`packages/shared/types/socketio-events/unwell-event-names.ts`). Aucun événement montant : la personne
// déclare par `POST /me/health/unwell` et lève par `DELETE /me/health/unwell`.

public extension Notification.Name {
    /// `unwell:declared` — l'objet est un `UnwellDeclared`.
    static let unwellDeclared = Notification.Name("me.meeshy.unwellDeclared")
    /// `unwell:cleared` — l'objet est un `UnwellCleared`.
    static let unwellCleared = Notification.Name("me.meeshy.unwellCleared")
}

/// Les deux flux de « je ne me sens pas bien », typés. Un écran s'y abonne sans connaître `NotificationCenter`.
public enum UnwellEvents {
    public static var declared: AnyPublisher<UnwellDeclared, Never> { publisher(.unwellDeclared) }
    public static var cleared: AnyPublisher<UnwellCleared, Never> { publisher(.unwellCleared) }

    private static func publisher<Event>(_ name: Notification.Name) -> AnyPublisher<Event, Never> {
        NotificationCenter.default.publisher(for: name)
            .compactMap { $0.object as? Event }
            .eraseToAnyPublisher()
    }
}

extension MessageSocketRoutes {

    static func unwell(_ m: MessageSocketManager) -> [SocketInboundRoute] {
        [
            m.route(.unwellDeclared, UnwellDeclared.self) { _, event in
                NotificationCenter.default.post(name: .unwellDeclared, object: event)
            },
            m.route(.unwellCleared, UnwellCleared.self) { _, event in
                NotificationCenter.default.post(name: .unwellCleared, object: event)
            },
        ]
    }
}
