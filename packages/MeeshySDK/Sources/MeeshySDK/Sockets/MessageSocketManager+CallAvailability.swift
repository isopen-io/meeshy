import Combine
import Foundation

// « DISPO POUR UN APPEL » (#18743) sur la socket de messages : `call-availability:updated` et
// `call-availability:cleared`, dans la room `user:<lecteur>`
// (`packages/shared/types/socketio-events/call-availability-event-names.ts`). Aucun événement montant : la personne
// pose par `PUT /me/call-availability` et éteint par `DELETE /me/call-availability`.

public extension Notification.Name {
    /// `call-availability:updated` — l'objet est un `CallAvailabilityUpdated`.
    static let callAvailabilityUpdated = Notification.Name("me.meeshy.callAvailabilityUpdated")
    /// `call-availability:cleared` — l'objet est un `CallAvailabilityCleared`.
    static let callAvailabilityCleared = Notification.Name("me.meeshy.callAvailabilityCleared")
}

/// Les deux flux de « dispo pour un appel », typés. Un écran s'y abonne sans connaître `NotificationCenter`.
public enum CallAvailabilityEvents {
    public static var updated: AnyPublisher<CallAvailabilityUpdated, Never> { publisher(.callAvailabilityUpdated) }
    public static var cleared: AnyPublisher<CallAvailabilityCleared, Never> { publisher(.callAvailabilityCleared) }

    private static func publisher<Event>(_ name: Notification.Name) -> AnyPublisher<Event, Never> {
        NotificationCenter.default.publisher(for: name)
            .compactMap { $0.object as? Event }
            .eraseToAnyPublisher()
    }
}

extension MessageSocketRoutes {

    static func callAvailability(_ m: MessageSocketManager) -> [SocketInboundRoute] {
        [
            m.route(.callAvailabilityUpdated, CallAvailabilityUpdated.self) { _, event in
                NotificationCenter.default.post(name: .callAvailabilityUpdated, object: event)
            },
            m.route(.callAvailabilityCleared, CallAvailabilityCleared.self) { _, event in
                NotificationCenter.default.post(name: .callAvailabilityCleared, object: event)
            },
        ]
    }
}
