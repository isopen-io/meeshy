import Foundation

// LA DÉDUCTION DU SOMMEIL (#18740) — une fonction PURE : des faits horodatés de l'appareil entrent, des passages
// « endormi·e depuis » / « réveillé·e depuis » sortent. Ni horloge, ni système, ni réseau : l'instant `now` et le
// calendrier (le fuseau local) sont des paramètres. La passerelle ne déduit rien, elle range ce que cette fonction
// rend et que l'appareil rapporte.
//
// - **Endormi·e** : le téléphone est en charge ET inactif (écran éteint, aucune app au premier plan) pendant au moins
//   `minimumStillness`, et ce calme a commencé la nuit (entre `nightStartHour` et `nightEndHour`, heures locales).
//   `since` = le début de ce calme : le début de l'inactivité, ou la mise en charge si elle vient après.
// - **Réveillé·e** (seulement après un endormissement) : la première activité hors de la nuit, `since` = cette
//   activité ; ou un débranchement suivi d'usage, `since` = le débranchement. Une activité nocturne sans
//   débranchement (un coup d'œil à 2 h, le téléphone en charge) ne réveille pas.

/// Un fait que l'appareil observe : actif (déverrouillé, app au premier plan), inactif, en charge, débranché.
public enum SleepSignalKind: String, Sendable, Equatable, Codable, CaseIterable {
    case active
    case inactive
    case charging
    case unplugged
}

public struct SleepSignal: Sendable, Equatable, Codable {
    public let kind: SleepSignalKind
    public let at: Date

    public init(_ kind: SleepSignalKind, at: Date) {
        self.kind = kind
        self.at = at
    }
}

/// Les seuils de la déduction — la nuit et le calme minimal.
public struct SleepInferenceRules: Sendable, Equatable {
    public let nightStartHour: Int
    public let nightEndHour: Int
    public let minimumStillness: TimeInterval

    public init(nightStartHour: Int = 21, nightEndHour: Int = 4, minimumStillness: TimeInterval = 30 * 60) {
        self.nightStartHour = nightStartHour
        self.nightEndHour = nightEndHour
        self.minimumStillness = minimumStillness
    }

    public static let standard = SleepInferenceRules()
}

/// Un passage déduit : à partir de `since`, la personne dort ou est réveillée.
public struct SleepTransition: Sendable, Equatable, Codable {
    public let state: SleepStateValue
    public let since: Date

    public init(state: SleepStateValue, since: Date) {
        self.state = state
        self.since = since
    }
}

public enum SleepInference {

    /// Les passages déduits des faits, dans l'ordre. Les faits postérieurs à `now` sont ignorés ; les faits sont triés.
    public static func transitions(
        _ signals: [SleepSignal], now: Date, calendar: Calendar, rules: SleepInferenceRules = .standard
    ) -> [SleepTransition] {
        let ordered = signals.filter { $0.at <= now }.enumerated()
            .sorted { $0.element.at == $1.element.at ? $0.offset < $1.offset : $0.element.at < $1.element.at }
            .map(\.element)
        let walked = ordered.reduce(Walk()) { walk, signal in
            walk.settling(at: signal.at, calendar: calendar, rules: rules).applying(signal, calendar: calendar, rules: rules)
        }
        return walked.settling(at: now, calendar: calendar, rules: rules).transitions
    }

    /// Le dernier passage déduit, `nil` quand rien ne se conclut.
    public static func current(
        _ signals: [SleepSignal], now: Date, calendar: Calendar, rules: SleepInferenceRules = .standard
    ) -> SleepTransition? {
        transitions(signals, now: now, calendar: calendar, rules: rules).last
    }

    /// L'instant tombe-t-il dans la nuit, à l'heure locale du calendrier ?
    public static func isNight(_ instant: Date, calendar: Calendar, rules: SleepInferenceRules = .standard) -> Bool {
        let hour = calendar.component(.hour, from: instant)
        guard rules.nightStartHour > rules.nightEndHour else {
            return hour >= rules.nightStartHour && hour < rules.nightEndHour
        }
        return hour >= rules.nightStartHour || hour < rules.nightEndHour
    }

    /// L'état de la marche dans les faits : aucun fait vu n'est encore une activité, rien n'est en charge.
    private struct Walk {
        var isActive = true
        var inactiveSince: Date?
        var chargingSince: Date?
        var isAsleep = false
        var unpluggedAt: Date?
        var transitions: [SleepTransition] = []

        /// Le calme (charge et inactivité) commencé la nuit et tenu assez longtemps devient un endormissement.
        func settling(at instant: Date, calendar: Calendar, rules: SleepInferenceRules) -> Walk {
            guard !isAsleep, !isActive, let inactive = inactiveSince, let charging = chargingSince else { return self }
            let start = max(inactive, charging)
            guard SleepInference.isNight(start, calendar: calendar, rules: rules),
                  instant.timeIntervalSince(start) >= rules.minimumStillness else { return self }
            var next = self
            next.isAsleep = true
            next.unpluggedAt = nil
            next.transitions.append(SleepTransition(state: .asleep, since: start))
            return next
        }

        func applying(_ signal: SleepSignal, calendar: Calendar, rules: SleepInferenceRules) -> Walk {
            var next = self
            switch signal.kind {
            case .inactive:
                if next.isActive { next.inactiveSince = signal.at }
                next.isActive = false
            case .active:
                next = next.waking(at: signal.at, calendar: calendar, rules: rules)
                next.isActive = true
                next.inactiveSince = nil
            case .charging:
                if next.chargingSince == nil { next.chargingSince = signal.at }
                next.unpluggedAt = nil
            case .unplugged:
                next.chargingSince = nil
                if next.isAsleep, next.unpluggedAt == nil { next.unpluggedAt = signal.at }
            }
            return next
        }

        private func waking(at instant: Date, calendar: Calendar, rules: SleepInferenceRules) -> Walk {
            guard isAsleep else { return self }
            let since: Date? = unpluggedAt
                ?? (SleepInference.isNight(instant, calendar: calendar, rules: rules) ? nil : instant)
            guard let since else { return self }
            var next = self
            next.isAsleep = false
            next.unpluggedAt = nil
            next.transitions.append(SleepTransition(state: .awake, since: since))
            return next
        }
    }
}

/// Le JOURNAL de l'appareil (#18740) : les faits observés des dernières 24 h et le dernier passage rapporté. Une
/// valeur pure : l'app l'écrit au repos, sur l'appareil seulement — il ne quitte jamais le téléphone, et seuls les
/// passages déduits partent, un par un.
public struct SleepSignalJournal: Sendable, Equatable, Codable {
    public private(set) var signals: [SleepSignal]
    public private(set) var lastReported: SleepTransition?

    /// Au-delà, un fait ne sert plus : la passerelle refuse un début plus vieux (`SleepContract.maxReportAge`).
    public static let retention: TimeInterval = SleepContract.maxReportAge
    public static let capacity = 200

    public init(signals: [SleepSignal] = [], lastReported: SleepTransition? = nil) {
        self.signals = signals
        self.lastReported = lastReported
    }

    public static let empty = SleepSignalJournal()

    /// Un fait de plus, à son instant ; le plus vieux tombe au-delà de la rétention ou de la capacité.
    public func recording(_ kind: SleepSignalKind, at instant: Date) -> SleepSignalJournal {
        SleepSignalJournal(signals: Self.bounded(signals + [SleepSignal(kind, at: instant)], now: instant),
                           lastReported: lastReported)
    }

    /// L'état de la charge lu à `instant`. Rien ne change s'il est celui qu'on connaît. Une mise en charge découverte
    /// pendant une inactivité (l'app était suspendue : on ignore quand elle a eu lieu) est datée du début de cette
    /// inactivité ; un débranchement, de l'instant où on le découvre.
    public func observingBattery(isCharging: Bool, at instant: Date) -> SleepSignalJournal {
        guard knownCharging != isCharging else { return self }
        guard isCharging, let inactive = openInactivity else {
            return recording(isCharging ? .charging : .unplugged, at: instant)
        }
        return recording(.charging, at: inactive)
    }

    /// Le passage rapporté avec succès : les suivants seuls partiront. Le repère n'avance que vers l'avant — un passage
    /// plus ancien que celui déjà rapporté ne le fait jamais reculer.
    public func reported(_ transition: SleepTransition) -> SleepSignalJournal {
        if let lastReported, lastReported.since >= transition.since { return self }
        return SleepSignalJournal(signals: signals, lastReported: transition)
    }

    /// Les passages à rapporter maintenant, dans l'ordre : postérieurs au dernier rapporté, dans la fenêtre que la
    /// passerelle accepte, et changeant d'état (deux « endormi·e » de suite n'en font qu'un).
    public func pending(now: Date, calendar: Calendar, rules: SleepInferenceRules = .standard) -> [SleepTransition] {
        let fresh = SleepInference.transitions(signals, now: now, calendar: calendar, rules: rules)
            .filter { transition in
                lastReported.map { transition.since > $0.since } ?? true
            }
            .filter { now.timeIntervalSince($0.since) < SleepContract.maxReportAge }
        return fresh.reduce(into: [SleepTransition]()) { kept, transition in
            let previous = kept.last?.state ?? lastReported?.state
            if previous != transition.state { kept.append(transition) }
        }
    }

    private var knownCharging: Bool? {
        signals.last { $0.kind == .charging || $0.kind == .unplugged }.map { $0.kind == .charging }
    }

    private var openInactivity: Date? {
        guard let last = signals.last(where: { $0.kind == .active || $0.kind == .inactive }), last.kind == .inactive else {
            return nil
        }
        return last.at
    }

    private static func bounded(_ signals: [SleepSignal], now: Date) -> [SleepSignal] {
        let recent = signals.filter { now.timeIntervalSince($0.at) <= retention }
            .sorted { $0.at < $1.at }
        return Array(recent.suffix(capacity))
    }
}
