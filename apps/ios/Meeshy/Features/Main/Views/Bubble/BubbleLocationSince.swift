import Foundation
import MeeshySDK

/// **Depuis quand la carte de position du fil montre ce lieu** (#25070), dit sous son titre. En direct : l'âge du
/// dernier relevé, « 30 s », « 2 min », « 7 h 15 min ». Fini, ou une position fixe : depuis le jour et l'heure du
/// message, le seul endroit où la date du dernier relevé persiste.
enum BubbleLocationSince: Equatable {
    /// `age` nil : ma propre carte, dont je suis la source à l'instant.
    case live(age: TimeInterval?)
    case since(Date)

    static func of(phase: BubbleLiveLocationPhase?, sentAt: Date, now: Date) -> BubbleLocationSince {
        switch phase {
        case nil, .ended?:
            return .since(sentAt)
        case .live(_, let updatedAt)?:
            return .live(age: updatedAt.map { now.timeIntervalSince(min($0, now)) })
        case .waiting?:
            return .live(age: max(0, now.timeIntervalSince(sentAt)))
        }
    }

    /// L'âge qui se dit : les secondes sous une minute, puis les minutes, puis les heures et les minutes.
    static func ageSeconds(_ age: TimeInterval) -> Int {
        let whole = max(1, MediaFormat.wholeSeconds(from: age))
        return whole < 60 ? whole : whole - whole % 60
    }

    /// La ligne entière : depuis quand, puis la distance à moi quand je la connais.
    func detail(distance: String?, now: Date, calendar: Calendar = .current, locale: Locale = .current) -> String {
        [when(now: now, calendar: calendar, locale: locale), distance].compactMap { $0 }.joined(separator: " · ")
    }

    private func when(now: Date, calendar: Calendar, locale: Locale) -> String {
        switch self {
        case .live(let age?):
            let shown = MediaFormat.duration(Self.ageSeconds(age), style: .twoUnitsAbbreviated, locale: locale)
            return String(format: String(localized: "location.card.liveReading",
                                         defaultValue: "En direct · relevé il y a %@", bundle: .main), shown)
        case .live(nil):
            return BubbleLocationFootnoteCopy.live
        case .since(let date):
            return String(format: String(localized: "location.card.since", defaultValue: "Depuis %@", bundle: .main),
                          LocationDayTime.text(date, now: now, calendar: calendar, locale: locale))
        }
    }
}
