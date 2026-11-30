import Combine
import Foundation

// Le sommeil déduit (#18740) sur la socket de messages : `sleep:updated` et `sleep:cleared`, dans la room `user:<id>`
// (`packages/shared/types/socketio-events/sleep-event-names.ts`). Aucun événement montant : l'appareil rapporte par
// `POST /me/device/sleep`.

public extension Notification.Name {
    /// `sleep:updated` — l'objet est un `SleepUpdated`.
    static let sleepUpdated = Notification.Name("me.meeshy.sleepUpdated")
    /// `sleep:cleared` — l'objet est un `SleepCleared`.
    static let sleepCleared = Notification.Name("me.meeshy.sleepCleared")
}

/// Les deux flux du sommeil, typés. Un écran s'y abonne sans connaître `NotificationCenter`.
public enum SleepEvents {
    public static var updated: AnyPublisher<SleepUpdated, Never> { publisher(.sleepUpdated) }
    public static var cleared: AnyPublisher<SleepCleared, Never> { publisher(.sleepCleared) }

    private static func publisher<Event>(_ name: Notification.Name) -> AnyPublisher<Event, Never> {
        NotificationCenter.default.publisher(for: name)
            .compactMap { $0.object as? Event }
            .eraseToAnyPublisher()
    }
}

extension MessageSocketRoutes {

    static func sleep(_ m: MessageSocketManager) -> [SocketInboundRoute] {
        [
            m.route(.sleepUpdated, SleepUpdated.self) { _, event in
                NotificationCenter.default.post(name: .sleepUpdated, object: event)
            },
            m.route(.sleepCleared, SleepCleared.self) { _, event in
                NotificationCenter.default.post(name: .sleepCleared, object: event)
            },
        ]
    }
}
