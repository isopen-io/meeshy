import Foundation

/// LE JOUR ET L'HEURE D'UNE POSITION (#25070) : « aujourd'hui à 13:40 », « hier à 13:40 », « vendredi à 18:12 »,
/// « le 21/10/2027 à 10:20 ». Le nom du jour ne se dit que dans la semaine écoulée : au-delà, il serait ambigu. Un instant
/// en avance sur l'horloge se lit au présent.
nonisolated enum LocationDayTime: Equatable {
    case today
    case yesterday
    case weekday
    case date

    /// Les jours écoulés au-delà desquels le nom du jour ne suffit plus.
    static let weekdayHorizon = 6

    static func kind(of instant: Date, now: Date, calendar: Calendar) -> LocationDayTime {
        let shown = min(instant, now)
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: shown),
                                           to: calendar.startOfDay(for: now)).day ?? 0
        switch days {
        case ..<1: return .today
        case 1: return .yesterday
        case 2...weekdayHorizon: return .weekday
        default: return .date
        }
    }

    static func text(_ instant: Date, now: Date, calendar: Calendar = .current, locale: Locale = .current) -> String {
        let shown = min(instant, now)
        let time = shown.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: locale, calendar: calendar,
                                                    timeZone: calendar.timeZone))
        switch kind(of: shown, now: now, calendar: calendar) {
        case .today:
            return String(format: String(localized: "location.when.today", defaultValue: "aujourd'hui à %@",
                                         bundle: .main), time)
        case .yesterday:
            return String(format: String(localized: "location.when.yesterday", defaultValue: "hier à %@",
                                         bundle: .main), time)
        case .weekday:
            let day = shown.formatted(Date.FormatStyle(locale: locale, calendar: calendar, timeZone: calendar.timeZone)
                .weekday(.wide))
            return String(format: String(localized: "location.when.weekday", defaultValue: "%1$@ à %2$@",
                                         bundle: .main), day, time)
        case .date:
            let date = shown.formatted(Date.FormatStyle(date: .numeric, time: .omitted, locale: locale,
                                                        calendar: calendar, timeZone: calendar.timeZone))
            return String(format: String(localized: "location.when.date", defaultValue: "le %1$@ à %2$@",
                                         bundle: .main), date, time)
        }
    }
}
