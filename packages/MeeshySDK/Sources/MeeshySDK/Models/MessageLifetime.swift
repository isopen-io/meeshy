import Foundation

/// **LA DURÉE DE VIE des messages d'une conversation** (#26334) — miroir de
/// `packages/shared/utils/message-lifetime.ts`, rejoué par les deux sur
/// `packages/shared/fixtures/message-lifetime.vectors.json`.
///
/// Distincte de la FLAMME d'un message (`expiresAt`, `ephemeralDuration`) : elle
/// est réglée pour toute la conversation, gravée sur chaque message à l'envoi
/// (`lifetimeSeconds`), et son échéance (`lifetimeEndsAt`) est la même pour tous.
public enum MessageLifetime {

    private static let minute = 60
    private static let hour = 60 * minute
    private static let day = 24 * hour
    private static let month = 30 * day
    private static let year = 365 * day

    /// Les durées proposées, dans l'ordre où un écran les montre.
    public static let presetsSeconds: [Int] = [
        30 * minute, hour, 12 * hour, 24 * hour, 7 * day, month, 3 * month, 9 * month, year,
    ]

    public static let boundsSeconds: ClosedRange<Int> = minute...(5 * year)
    public static let stepSeconds: Int = minute

    /// Ce qu'un réglage accepte : des minutes entières, dans les bornes. Désactiver s'écrit `nil`, jamais 0.
    public static func admits(seconds: Int) -> Bool {
        boundsSeconds.contains(seconds) && seconds % stepSeconds == 0
    }

    public enum Unit: String, CaseIterable, Sendable {
        case year, month, day, hour, minute

        var minutes: Int {
            switch self {
            case .year: return MessageLifetime.year / MessageLifetime.minute
            case .month: return MessageLifetime.month / MessageLifetime.minute
            case .day: return MessageLifetime.day / MessageLifetime.minute
            case .hour: return MessageLifetime.hour / MessageLifetime.minute
            case .minute: return 1
            }
        }
    }

    public struct Part: Equatable, Sendable {
        public let value: Int
        public let unit: Unit

        public init(value: Int, unit: Unit) {
            self.value = value
            self.unit = unit
        }
    }

    /// Comment une durée se dit : des nombres et des unités, jamais une phrase.
    public struct Spelling: Equatable, Sendable {
        public let parts: [Part]
        /// Il en reste plus que ce que les deux unités disent.
        public let approximate: Bool

        public init(parts: [Part], approximate: Bool) {
            self.parts = parts
            self.approximate = approximate
        }
    }

    /// Les deux plus grandes unités non nulles. Vingt-quatre heures tout juste
    /// restent des heures, comme on les choisit. Aucun plafond : un client livré
    /// doit pouvoir dire une durée qu'un serveur à venir admettrait.
    public static func spelling(minutes: Int) -> Spelling? {
        guard minutes >= 1 else { return nil }
        if minutes == Unit.day.minutes {
            return Spelling(parts: [Part(value: day / hour, unit: .hour)], approximate: false)
        }
        let spelled = Unit.allCases.reduce((left: minutes, parts: [Part]())) { state, unit in
            guard state.left >= unit.minutes else { return state }
            return (state.left % unit.minutes, state.parts + [Part(value: state.left / unit.minutes, unit: unit)])
        }
        return Spelling(parts: Array(spelled.parts.prefix(2)), approximate: spelled.parts.count > 2)
    }

    /// `nil` quand ce n'est pas un nombre entier de minutes : la durée ne se dit pas.
    public static func spelling(seconds: Int) -> Spelling? {
        guard seconds % minute == 0 else { return nil }
        return spelling(minutes: seconds / minute)
    }
}
