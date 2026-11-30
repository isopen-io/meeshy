import Foundation

/// Ce que l'appareil dit de son activité (#18742), hors de CoreMotion pour être éprouvé sans appareil : les drapeaux de
/// `CMMotionActivity`, sa confiance et son début. Seule une confiance moyenne au moins se dit. En voiture arrêtée,
/// l'appareil se dit à la fois immobile et en voiture : le véhicule l'emporte, puis le vélo, la marche (la course en
/// est une), l'immobilité. iOS ne lit jamais `transit` : `CMMotionActivity` ne distingue pas un train d'une voiture.
public struct MotionReading: Sendable, Equatable {
    public enum Confidence: Sendable { case low, medium, high }

    public let stationary: Bool
    public let walking: Bool
    public let running: Bool
    public let cycling: Bool
    public let automotive: Bool
    public let confidence: Confidence
    public let startDate: Date

    public init(stationary: Bool, walking: Bool, running: Bool, cycling: Bool, automotive: Bool,
                confidence: Confidence, startDate: Date) {
        self.stationary = stationary
        self.walking = walking
        self.running = running
        self.cycling = cycling
        self.automotive = automotive
        self.confidence = confidence
        self.startDate = startDate
    }

    /// Le mode confirmé et son début, `nil` sur une confiance basse ou une activité inconnue.
    public var observation: MotionObservation? {
        guard confidence != .low else { return nil }
        let ranked: [(Bool, MotionMode)] = [
            (automotive, .automotive), (cycling, .cycling), (running || walking, .walking), (stationary, .stationary),
        ]
        return ranked.first { $0.0 }.map { MotionObservation(mode: $0.1, since: startDate) }
    }
}

/// Un mode confirmé par l'appareil, et depuis quand.
public struct MotionObservation: Sendable, Equatable {
    public let mode: MotionMode
    public let since: Date

    public init(mode: MotionMode, since: Date) {
        self.mode = mode
        self.since = since
    }
}

/// Le dernier rapport parti : de quoi ne pas renvoyer un même mode plus souvent que nécessaire.
public struct MotionReportLedger: Sendable, Equatable, Codable {
    public let mode: MotionMode
    public let since: Date
    public let sentAt: Date

    public init(mode: MotionMode, since: Date, sentAt: Date) {
        self.mode = mode
        self.since = since
        self.sentAt = sentAt
    }
}

/// QUAND rapporter (#18742) — une règle pure : rien sans mode confirmé ; un mode neuf part tout de suite ; un même mode
/// se RAPPELLE avant son expiration côté serveur (toutes les 20 min en mouvement pour 30 min de vie, toutes les 4 h
/// immobile pour 6 h), jamais plus souvent. Le début envoyé reste dans la fenêtre que la passerelle accepte.
public enum MotionReportPolicy {

    public static let movingReminder: TimeInterval = 20 * 60
    public static let stationaryReminder: TimeInterval = 4 * 3_600
    /// La marge sous `maxReportAge` : un début plus ancien est ramené à `now − (24 h − 1 h)`.
    static let ageMargin: TimeInterval = 3_600

    public static func reminderInterval(for mode: MotionMode) -> TimeInterval {
        mode == .stationary ? stationaryReminder : movingReminder
    }

    public static func next(observed: MotionObservation?, lastSent: MotionReportLedger?, now: Date) -> MotionReport? {
        guard let observed else { return nil }
        guard let lastSent, lastSent.mode == observed.mode else {
            return MotionReport(mode: observed.mode, since: reportable(observed.since, now: now))
        }
        let elapsed = now.timeIntervalSince(lastSent.sentAt)
        guard elapsed < 0 || elapsed >= reminderInterval(for: observed.mode) else { return nil }
        return MotionReport(mode: observed.mode, since: reportable(min(lastSent.since, observed.since), now: now))
    }

    public static func sent(_ report: MotionReport, at instant: Date) -> MotionReportLedger {
        MotionReportLedger(mode: report.mode, since: report.since, sentAt: instant)
    }

    private static func reportable(_ since: Date, now: Date) -> Date {
        let oldest = now.addingTimeInterval(-(MotionContract.maxReportAge - ageMargin))
        return max(min(since, now), oldest)
    }
}
