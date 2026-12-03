import Combine
import Foundation

// La distance d'un Sang (#18752) sur la socket de messages : `blood-distance:updated` et `blood-distance:cleared`, dans la
// room `user:<id>` (`packages/shared/types/socketio-events/blood-distance-event-names.ts`). Aucun événement montant : la
// passerelle recalcule quand une position du Sang est rangée.

public extension Notification.Name {
    /// `blood-distance:updated` — l'objet est un `BloodDistanceUpdated`.
    static let bloodDistanceUpdated = Notification.Name("me.meeshy.bloodDistanceUpdated")
    /// `blood-distance:cleared` — l'objet est un `BloodDistanceCleared`.
    static let bloodDistanceCleared = Notification.Name("me.meeshy.bloodDistanceCleared")
}

/// Les deux flux de la distance d'un Sang, typés. Un écran s'y abonne sans connaître `NotificationCenter`.
public enum BloodDistanceEvents {
    public static var updated: AnyPublisher<BloodDistanceUpdated, Never> { publisher(.bloodDistanceUpdated) }
    public static var cleared: AnyPublisher<BloodDistanceCleared, Never> { publisher(.bloodDistanceCleared) }

    private static func publisher<Event>(_ name: Notification.Name) -> AnyPublisher<Event, Never> {
        NotificationCenter.default.publisher(for: name)
            .compactMap { $0.object as? Event }
            .eraseToAnyPublisher()
    }
}

extension MessageSocketRoutes {

    static func bloodDistance(_ m: MessageSocketManager) -> [SocketInboundRoute] {
        [
            m.route(.bloodDistanceUpdated, BloodDistanceUpdated.self) { _, event in
                NotificationCenter.default.post(name: .bloodDistanceUpdated, object: event)
            },
            m.route(.bloodDistanceCleared, BloodDistanceCleared.self) { _, event in
                NotificationCenter.default.post(name: .bloodDistanceCleared, object: event)
            },
        ]
    }
}
