import Foundation

/// Le JOUR LOCAL de l'appareil (#18750), en fonctions pures : le jour calendaire grégorien (`YYYY-MM-DD`) dans un
/// fuseau, et le minuit local qui l'ouvre — ce que le podomètre interroge (`début du jour local` → maintenant).
public enum DailyActivityDay {

    /// `isCalendarDay` du contrat : une forme `YYYY-MM-DD` qui désigne un jour qui existe.
    public static func isCalendarDay(_ value: String) -> Bool {
        let parts = value.split(separator: "-", omittingEmptySubsequences: false)
        guard value.count == 10, parts.count == 3, parts[0].count == 4, parts[1].count == 2, parts[2].count == 2,
              let year = Int(parts[0]), let month = Int(parts[1]), let day = Int(parts[2]) else { return false }
        var components = DateComponents(year: year, month: month, day: day)
        components.calendar = gregorian(TimeZone(identifier: "UTC") ?? .current)
        guard let date = components.date else { return false }
        return localDay(of: date, in: TimeZone(identifier: "UTC") ?? .current) == value
    }

    /// Le jour calendaire de `instant` dans `timeZone`, toujours grégorien et en chiffres latins, quelle que soit la
    /// langue ou le calendrier du poste.
    public static func localDay(of instant: Date, in timeZone: TimeZone) -> String {
        let parts = gregorian(timeZone).dateComponents([.year, .month, .day], from: instant)
        return String(format: "%04d-%02d-%02d", locale: Locale(identifier: "en_US_POSIX"),
                      parts.year ?? 1970, parts.month ?? 1, parts.day ?? 1)
    }

    /// Le minuit local qui ouvre le jour de `instant` dans `timeZone` (passage d'heure compris).
    public static func startOfDay(of instant: Date, in timeZone: TimeZone) -> Date {
        gregorian(timeZone).startOfDay(for: instant)
    }

    private static func gregorian(_ timeZone: TimeZone) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        calendar.locale = Locale(identifier: "en_US_POSIX")
        return calendar
    }
}

/// Ce que le podomètre de l'appareil a compté depuis le début du jour local : des pas et, s'il la connaît, une distance.
/// Hors de CoreMotion pour être éprouvé sans appareil.
public struct DailyActivityReading: Sendable, Equatable {
    public let steps: Int
    public let distanceMeters: Double?

    public init(steps: Int, distanceMeters: Double?) {
        self.steps = steps
        self.distanceMeters = distanceMeters
    }
}

/// Le dernier rapport parti : son jour, son fuseau, ses valeurs ARRONDIES et son heure de départ.
public struct DailyActivityReportLedger: Sendable, Equatable {
    public let day: String
    public let timezone: String
    public let steps: Int
    public let distanceMeters: Int?
    public let sentAt: Date

    public init(day: String, timezone: String, steps: Int, distanceMeters: Int?, sentAt: Date) {
        self.day = day
        self.timezone = timezone
        self.steps = steps
        self.distanceMeters = distanceMeters
        self.sentAt = sentAt
    }
}

/// QUAND et QUOI rapporter (#18750) — des règles pures. Le rapport porte le jour LOCAL, des valeurs bornées au contrat
/// et la distance seulement si l'appareil la connaît. Il part si rien n'est parti ce jour-là ; sinon, seulement quand
/// la valeur ARRONDIE (centaine de pas inférieure, 100 m) a changé, et jamais plus d'une fois toutes les 15 minutes. Un
/// autre jour ou un autre fuseau (un voyage) est une autre journée : son premier rapport part tout de suite.
/// Une valeur arrondie inchangée ne repart pas : la passerelle ne la réémettrait de toute façon pas.
public enum DailyActivityReportPolicy {

    /// Les pas à la centaine INFÉRIEURE (`roundActivitySteps`).
    public static func roundedSteps(_ steps: Int) -> Int {
        let granularity = DailyActivityContract.stepsGranularity
        return (max(0, steps) / granularity) * granularity
    }

    /// La distance à 100 m près (`roundActivityDistance`).
    public static func roundedDistance(_ meters: Int) -> Int {
        let granularity = Double(DailyActivityContract.distanceGranularityMeters)
        return Int((Double(max(0, meters)) / granularity).rounded()) * DailyActivityContract.distanceGranularityMeters
    }

    /// Le rapport d'une lecture faite à `now` dans `timeZone` : le jour local, les pas et la distance bornés au contrat.
    /// Une distance inconnue, négative ou non finie reste ABSENTE — jamais estimée.
    public static func report(of reading: DailyActivityReading, at now: Date, in timeZone: TimeZone) -> DailyActivityReport {
        let distance = reading.distanceMeters.flatMap { meters -> Int? in
            guard meters.isFinite, meters >= 0 else { return nil }
            return min(Int(meters.rounded()), DailyActivityContract.maxDistanceMeters)
        }
        return DailyActivityReport(day: DailyActivityDay.localDay(of: now, in: timeZone),
                              steps: min(max(0, reading.steps), DailyActivityContract.maxSteps),
                              distanceMeters: distance,
                              timezone: timeZone.identifier)
    }

    /// Ce qui doit partir maintenant, `nil` s'il n'y a rien à envoyer.
    public static func next(_ report: DailyActivityReport, lastSent: DailyActivityReportLedger?, now: Date) -> DailyActivityReport? {
        guard let lastSent, lastSent.day == report.day, lastSent.timezone == report.timezone else { return report }
        let unchanged = lastSent.steps == roundedSteps(report.steps)
            && lastSent.distanceMeters == report.distanceMeters.map(roundedDistance)
        guard !unchanged else { return nil }
        let elapsed = now.timeIntervalSince(lastSent.sentAt)
        guard elapsed < 0 || elapsed >= DailyActivityContract.reportInterval else { return nil }
        return report
    }

    /// La trace d'un rapport parti à `instant` : son jour et ses valeurs arrondies.
    public static func sent(_ report: DailyActivityReport, at instant: Date) -> DailyActivityReportLedger {
        DailyActivityReportLedger(day: report.day, timezone: report.timezone, steps: roundedSteps(report.steps),
                             distanceMeters: report.distanceMeters.map(roundedDistance), sentAt: instant)
    }
}
