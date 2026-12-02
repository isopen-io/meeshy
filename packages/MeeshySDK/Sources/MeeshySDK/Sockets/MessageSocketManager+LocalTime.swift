import Combine
import Foundation

// L'heure locale (#18739) sur la socket de messages : `local-time:updated` et `local-time:cleared`, dans la room
// `user:<id>` (`packages/shared/types/socketio-events/local-time-event-names.ts`). Aucun événement montant : l'appareil
// rapporte par `PUT /me/device/time-zone`.

public extension Notification.Name {
    /// `local-time:updated` — l'objet est un `LocalTimeUpdated`.
    static let localTimeUpdated = Notification.Name("me.meeshy.localTimeUpdated")
    /// `local-time:cleared` — l'objet est un `LocalTimeCleared`.
    static let localTimeCleared = Notification.Name("me.meeshy.localTimeCleared")
}

/// Les deux flux de l'heure locale, typés. Un écran s'y abonne sans connaître `NotificationCenter`.
public enum LocalTimeEvents {
    public static var updated: AnyPublisher<LocalTimeUpdated, Never> { publisher(.localTimeUpdated) }
    public static var cleared: AnyPublisher<LocalTimeCleared, Never> { publisher(.localTimeCleared) }

    private static func publisher<Event>(_ name: Notification.Name) -> AnyPublisher<Event, Never> {
        NotificationCenter.default.publisher(for: name)
            .compactMap { $0.object as? Event }
            .eraseToAnyPublisher()
    }
}

extension MessageSocketRoutes {

    static func localTime(_ m: MessageSocketManager) -> [SocketInboundRoute] {
        [
            m.route(.localTimeUpdated, LocalTimeUpdated.self) { _, event in
                NotificationCenter.default.post(name: .localTimeUpdated, object: event)
            },
            m.route(.localTimeCleared, LocalTimeCleared.self) { _, event in
                NotificationCenter.default.post(name: .localTimeCleared, object: event)
            },
        ]
    }
}
