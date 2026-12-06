import Combine
import Foundation

// MES PAS DU JOUR (#18750) sur la socket de messages : `activity:updated` et `activity:cleared`, dans la room
// `user:<Sang>` (`packages/shared/types/socketio-events/activity-event-names.ts`). Aucun événement montant : l'appareil
// rapporte par `POST /me/device/activity`. À ne pas confondre avec `MessageSocketManager+ActivitySignals.swift`
// (l'activité d'une conversation) ni avec `inactivity:*` (l'alerte « Tout va bien ? »).

public extension Notification.Name {
    /// `activity:updated` — l'objet est un `DailyActivityUpdated`.
    static let dailyActivityUpdated = Notification.Name("me.meeshy.dailyActivityUpdated")
    /// `activity:cleared` — l'objet est un `DailyActivityCleared`.
    static let dailyActivityCleared = Notification.Name("me.meeshy.dailyActivityCleared")
}

/// Les deux flux de mes pas du jour, typés. Un écran s'y abonne sans connaître `NotificationCenter`.
public enum DailyActivityEvents {
    public static var updated: AnyPublisher<DailyActivityUpdated, Never> { publisher(.dailyActivityUpdated) }
    public static var cleared: AnyPublisher<DailyActivityCleared, Never> { publisher(.dailyActivityCleared) }

    private static func publisher<Event>(_ name: Notification.Name) -> AnyPublisher<Event, Never> {
        NotificationCenter.default.publisher(for: name)
            .compactMap { $0.object as? Event }
            .eraseToAnyPublisher()
    }
}

extension MessageSocketRoutes {

    static func dailyActivity(_ m: MessageSocketManager) -> [SocketInboundRoute] {
        [
            m.route(.activityUpdated, DailyActivityUpdated.self) { _, event in
                NotificationCenter.default.post(name: .dailyActivityUpdated, object: event)
            },
            m.route(.activityCleared, DailyActivityCleared.self) { _, event in
                NotificationCenter.default.post(name: .dailyActivityCleared, object: event)
            },
        ]
    }
}
