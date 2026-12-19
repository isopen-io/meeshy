import Foundation

/// One rung of the compact relative-time ladder used by post, reel, comment,
/// story, notification and conversation-list timestamps. Carries the numeric
/// value but no localized text, so the view layer owns the wording.
public enum RelativeTimeUnit: Equatable, Sendable {
    case seconds(Int)
    case minutes(Int)
    case hours(Int)
    case days(Int)
    case weeks(Int)
    case months(Int)
    case years(Int)
}

/// Pure, locale-agnostic classification of how long ago a timestamp occurred.
///
/// The thresholds live here as the single source of truth; rendering (localized
/// unit suffixes) stays in the UI layer so the SDK holds no presentation
/// strings. Ladder, one number and one unit at every age (#24731):
/// seconds (1–59) → minutes → hours → days (under a week) → weeks (under three
/// months, so 1–12) → months (under a year, capped at 11) → years.
/// Approximations: a month is 30 days, three months is 90 days, a year is 365
/// days. Mirrored by `RelativeTime.classify` in the Android `core/model`.
public enum RelativeTime {
    /// Classifies `date` relative to `reference` (default: now). A timestamp
    /// that is this very second, in the future or clock-skewed reads one second
    /// rather than zero or a negative count.
    public static func classify(_ date: Date, reference: Date = Date()) -> RelativeTimeUnit {
        let seconds = max(1, Int(reference.timeIntervalSince(date)))
        if seconds < 60 { return .seconds(seconds) }
        if seconds < 3_600 { return .minutes(seconds / 60) }
        if seconds < 86_400 { return .hours(seconds / 3_600) }
        let days = seconds / 86_400
        if days < 7 { return .days(days) }
        if days < 90 { return .weeks(days / 7) }
        if days < 365 { return .months(min(11, days / 30)) }
        return .years(days / 365)
    }
}
