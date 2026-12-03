import Combine
import Foundation
import MeeshySDK

/// QUAND rapporter le fuseau de l'appareil (#18739) — une décision de l'app, pas du SDK. Un rapport ne part que
/// connecté au compte, pour un fuseau lisible, et seulement s'il diffère du dernier envoi RÉUSSI ; un rapport échoué se
/// refait à l'observation suivante. Les observations arrivent une par une (`LocalTimeCenter` les fait passer par une
/// file ordonnée) : deux rapports ne se croisent jamais sur le réseau.
@MainActor
final class LocalTimeReporter {

    private let service: LocalTimeServiceProviding
    private let isSignedIn: () -> Bool
    private(set) var lastReported: String?

    nonisolated deinit {}

    init(service: LocalTimeServiceProviding, isSignedIn: @escaping () -> Bool) {
        self.service = service
        self.isSignedIn = isSignedIn
    }

    func observe(timeZone: String) async {
        guard isSignedIn(), timeZone != lastReported, LocalTimeZones.timeZone(timeZone) != nil else { return }
        guard case .stored = await service.report(timeZone: timeZone) else { return }
        lastReported = timeZone
    }

    /// Le compte change : le fuseau rapporté appartenait à l'autre session.
    func reset() {
        lastReported = nil
    }
}

/// Le seul endroit qui lit le fuseau du système. `TimeZone.current` est mis en cache par Foundation : il se relit après
/// `resetSystemTimeZone`, et chaque changement arrive par `NSSystemTimeZoneDidChange`.
enum SystemTimeZone {

    static var identifier: String {
        NSTimeZone.resetSystemTimeZone()
        return TimeZone.current.identifier
    }

    static var changes: AnyPublisher<Void, Never> {
        NotificationCenter.default
            .publisher(for: .NSSystemTimeZoneDidChange)
            .map { _ in () }
            .eraseToAnyPublisher()
    }
}
