import Foundation
import Testing
@testable import MeeshySDK

/// QUAND et QUOI rapporter de mes pas du jour (#18750) : le jour LOCAL (passage d'heure compris), les valeurs bornées au
/// contrat, une distance inconnue absente ; un premier rapport du jour part tout de suite, puis seulement quand la valeur
/// ARRONDIE change, et jamais plus d'une fois toutes les 15 minutes.
struct DailyActivityReportPolicyTests {

    private let paris = TimeZone(identifier: "Europe/Paris")!
    private let auckland = TimeZone(identifier: "Pacific/Auckland")!
    /// 2026-12-04T22:30:00Z — 23 h 30 à Paris, le 5 décembre 11 h 30 à Auckland.
    private let lateEvening = Date(timeIntervalSince1970: 1_796_423_400)

    private func report(steps: Int, distance: Int? = nil, day: String = "2026-12-04", timezone: String = "Europe/Paris") -> DailyActivityReport {
        DailyActivityReport(day: day, steps: steps, distanceMeters: distance, timezone: timezone)
    }

    // MARK: - Le jour local

    @Test func localDay_isTheCalendarDayOfTheTimeZone() {
        #expect(DailyActivityDay.localDay(of: lateEvening, in: paris) == "2026-12-04")
        #expect(DailyActivityDay.localDay(of: lateEvening, in: auckland) == "2026-12-05")
    }

    @Test func startOfDay_isLocalMidnight_evenOnADaylightSavingDay() {
        let start = DailyActivityDay.startOfDay(of: lateEvening, in: paris)
        #expect(start == Date(timeIntervalSince1970: 1_796_338_800))
        // 2026-03-29, passage à l'heure d'été à Paris : minuit vaut encore UTC+1.
        let dstNoon = Date(timeIntervalSince1970: 1_774_782_000)
        #expect(DailyActivityDay.startOfDay(of: dstNoon, in: paris) == Date(timeIntervalSince1970: 1_774_738_800))
        #expect(DailyActivityDay.localDay(of: dstNoon, in: paris) == "2026-03-29")
    }

    @Test func isCalendarDay_acceptsOnlyAnExistingDay() {
        #expect(DailyActivityDay.isCalendarDay("2026-12-04"))
        #expect(DailyActivityDay.isCalendarDay("2028-02-29"))
        #expect(!DailyActivityDay.isCalendarDay("2026-02-29"))
        #expect(!DailyActivityDay.isCalendarDay("2026-12-4"))
        #expect(!DailyActivityDay.isCalendarDay("hier"))
    }

    // MARK: - Le rapport

    @Test func report_carriesTheLocalDayTheTimeZoneAndTheRawValues() {
        let built = DailyActivityReportPolicy.report(of: DailyActivityReading(steps: 6_432, distanceMeters: 4_210.6), at: lateEvening, in: auckland)
        #expect(built == DailyActivityReport(day: "2026-12-05", steps: 6_432, distanceMeters: 4_211, timezone: "Pacific/Auckland"))
    }

    @Test func report_anUnknownOrAbsurdDistance_staysAbsent_andValuesAreBounded() {
        let unknown = DailyActivityReportPolicy.report(of: DailyActivityReading(steps: 10, distanceMeters: nil), at: lateEvening, in: paris)
        #expect(unknown.distanceMeters == nil)
        let notFinite = DailyActivityReportPolicy.report(of: DailyActivityReading(steps: 10, distanceMeters: .nan), at: lateEvening, in: paris)
        #expect(notFinite.distanceMeters == nil)
        let negative = DailyActivityReportPolicy.report(of: DailyActivityReading(steps: -5, distanceMeters: -1), at: lateEvening, in: paris)
        #expect(negative.steps == 0 && negative.distanceMeters == nil)
        let huge = DailyActivityReportPolicy.report(of: DailyActivityReading(steps: 999_999, distanceMeters: 999_999), at: lateEvening, in: paris)
        #expect(huge.steps == DailyActivityContract.maxSteps && huge.distanceMeters == DailyActivityContract.maxDistanceMeters)
    }

    @Test func rounding_followsTheServer() {
        #expect(DailyActivityReportPolicy.roundedSteps(6_499) == 6_400)
        #expect(DailyActivityReportPolicy.roundedSteps(99) == 0)
        #expect(DailyActivityReportPolicy.roundedDistance(4_249) == 4_200)
        #expect(DailyActivityReportPolicy.roundedDistance(4_250) == 4_300)
    }

    // MARK: - Quand envoyer

    @Test func next_withNothingSent_sendsAtOnce() {
        #expect(DailyActivityReportPolicy.next(report(steps: 0), lastSent: nil, now: lateEvening) == report(steps: 0))
    }

    @Test func next_sameRoundedValue_isNeverSent_evenLater() {
        let sent = DailyActivityReportPolicy.sent(report(steps: 6_432, distance: 4_210), at: lateEvening)
        let later = lateEvening.addingTimeInterval(3_600)
        #expect(DailyActivityReportPolicy.next(report(steps: 6_499, distance: 4_249), lastSent: sent, now: later) == nil)
    }

    @Test func next_aChangedValue_waitsFifteenMinutes() {
        let sent = DailyActivityReportPolicy.sent(report(steps: 6_432), at: lateEvening)
        let changed = report(steps: 6_532)
        #expect(DailyActivityReportPolicy.next(changed, lastSent: sent, now: lateEvening.addingTimeInterval(14 * 60 + 59)) == nil)
        #expect(DailyActivityReportPolicy.next(changed, lastSent: sent, now: lateEvening.addingTimeInterval(15 * 60)) == changed)
    }

    @Test func next_aChangedDistanceAlone_alsoCounts() {
        let sent = DailyActivityReportPolicy.sent(report(steps: 6_432, distance: 4_210), at: lateEvening)
        let farther = report(steps: 6_432, distance: 4_400)
        #expect(DailyActivityReportPolicy.next(farther, lastSent: sent, now: lateEvening.addingTimeInterval(15 * 60)) == farther)
    }

    @Test func next_aNewDayOrAnotherTimeZone_sendsAtOnce() {
        let sent = DailyActivityReportPolicy.sent(report(steps: 6_432), at: lateEvening)
        let soon = lateEvening.addingTimeInterval(60)
        let tomorrow = report(steps: 0, day: "2026-12-05")
        #expect(DailyActivityReportPolicy.next(tomorrow, lastSent: sent, now: soon) == tomorrow)
        let travelled = report(steps: 6_432, timezone: "America/New_York")
        #expect(DailyActivityReportPolicy.next(travelled, lastSent: sent, now: soon) == travelled)
    }

    @Test func next_aClockThatWentBack_doesNotBlockForever() {
        let sent = DailyActivityReportPolicy.sent(report(steps: 6_432), at: lateEvening)
        let changed = report(steps: 7_000)
        #expect(DailyActivityReportPolicy.next(changed, lastSent: sent, now: lateEvening.addingTimeInterval(-60)) == changed)
    }

    @Test func sent_keepsTheRoundedValues() {
        let sent = DailyActivityReportPolicy.sent(report(steps: 6_432, distance: 4_210), at: lateEvening)
        #expect(sent == DailyActivityReportLedger(day: "2026-12-04", timezone: "Europe/Paris", steps: 6_400, distanceMeters: 4_200, sentAt: lateEvening))
    }
}
