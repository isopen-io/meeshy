import Combine
import Foundation

// Le mode de déplacement (#18742) sur la socket de messages : `motion:updated` et `motion:cleared`, dans la room
// `user:<id>` (`packages/shared/types/socketio-events/motion-event-names.ts`). Aucun événement montant : l'appareil
// rapporte par `POST /me/device/motion`.

public extension Notification.Name {
    /// `motion:updated` — l'objet est un `MotionUpdated`.
    static let motionUpdated = Notification.Name("me.meeshy.motionUpdated")
    /// `motion:cleared` — l'objet est un `MotionCleared`.
    static let motionCleared = Notification.Name("me.meeshy.motionCleared")
}

/// Les deux flux du mode de déplacement, typés. Un écran s'y abonne sans connaître `NotificationCenter`.
public enum MotionEvents {
    public static var updated: AnyPublisher<MotionUpdated, Never> { publisher(.motionUpdated) }
    public static var cleared: AnyPublisher<MotionCleared, Never> { publisher(.motionCleared) }

    private static func publisher<Event>(_ name: Notification.Name) -> AnyPublisher<Event, Never> {
        NotificationCenter.default.publisher(for: name)
            .compactMap { $0.object as? Event }
            .eraseToAnyPublisher()
    }
}

extension MessageSocketRoutes {

    static func motion(_ m: MessageSocketManager) -> [SocketInboundRoute] {
        [
            m.route(.motionUpdated, MotionUpdated.self) { _, event in
                NotificationCenter.default.post(name: .motionUpdated, object: event)
            },
            m.route(.motionCleared, MotionCleared.self) { _, event in
                NotificationCenter.default.post(name: .motionCleared, object: event)
            },
        ]
    }
}
