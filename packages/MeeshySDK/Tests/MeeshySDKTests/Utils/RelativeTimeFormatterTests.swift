import Foundation
import Testing
@testable import MeeshySDK

struct RelativeTimeFormatterTests {
    // Deterministic UTC calendar so day boundaries ("hier", day deltas) and the
    // absolute fallback are stable regardless of the test machine's time zone.
    private func utc() -> Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }

    private func at(_ y: Int, _ m: Int, _ d: Int, _ h: Int = 12, _ min: Int = 0, cal: Calendar) -> Date {
        cal.date(from: DateComponents(year: y, month: m, day: d, hour: h, minute: min))!
    }

    // MARK: - Short — 25sec / 43min / 12h / 2j / 12sem / 11mois / 1an (#24731)

    private func short(_ seconds: TimeInterval) -> String {
        let now = Date(timeIntervalSince1970: 1_700_000_000)
        return RelativeTimeFormatter.shortString(for: now.addingTimeInterval(-seconds), now: now)
    }

    @Test func short_seconds() {
        #expect(short(25) == "25sec")
        #expect(short(59) == "59sec")
    }

    @Test func short_justPosted_neverReadsZero() {
        #expect(short(0) == "1sec")
    }

    @Test func short_minutes() {
        #expect(short(60) == "1min")
        #expect(short(43 * 60 + 12) == "43min")
    }

    @Test func short_hours() {
        #expect(short(12 * 3_600) == "12h")
        #expect(short(23 * 3_600 + 3_599) == "23h")
    }

    @Test func short_days() {
        #expect(short(2 * 86_400) == "2j")
        #expect(short(6 * 86_400) == "6j")
    }

    @Test func short_weeks_runUntilThreeMonths() {
        #expect(short(7 * 86_400) == "1sem")
        #expect(short(89 * 86_400) == "12sem")
    }

    @Test func short_months_runUntilAYear() {
        #expect(short(90 * 86_400) == "3mois")
        #expect(short(364 * 86_400) == "11mois")
    }

    @Test func short_years_agreeInNumber() {
        #expect(short(365 * 86_400) == "1an")
        #expect(short(800 * 86_400) == "2ans")
    }

    @Test func short_styleEntryPoint_matchesShortString() {
        let now = Date(timeIntervalSince1970: 1_700_000_000)
        let date = now.addingTimeInterval(-2 * 86_400)
        #expect(RelativeTimeFormatter.string(for: date, style: .short, now: now) == "2j")
    }

    // MARK: - Long

    @Test func long_underThirtySeconds_isJustNow() {
        let cal = utc()
        let now = at(2026, 6, 13, cal: cal)
        #expect(RelativeTimeFormatter.longString(for: now.addingTimeInterval(-20), now: now, calendar: cal) == "maintenant")
    }

    @Test func long_seconds() {
        let cal = utc()
        let now = at(2026, 6, 13, cal: cal)
        #expect(RelativeTimeFormatter.longString(for: now.addingTimeInterval(-45), now: now, calendar: cal) == "il y a 45s")
    }

    @Test func long_minutes() {
        let cal = utc()
        let now = at(2026, 6, 13, cal: cal)
        #expect(RelativeTimeFormatter.longString(for: now.addingTimeInterval(-5 * 60), now: now, calendar: cal) == "il y a 5 min")
    }

    @Test func long_sameDay_hours() {
        let cal = utc()
        let now = at(2026, 6, 13, 12, cal: cal)
        let earlier = at(2026, 6, 13, 9, cal: cal)
        #expect(RelativeTimeFormatter.longString(for: earlier, now: now, calendar: cal) == "il y a 3h")
    }

    @Test func long_yesterday_acrossMidnight() {
        let cal = utc()
        let now = at(2026, 6, 13, 9, cal: cal)
        let yesterdayEvening = at(2026, 6, 12, 20, cal: cal)
        #expect(RelativeTimeFormatter.longString(for: yesterdayEvening, now: now, calendar: cal) == "hier")
    }

    @Test func long_daysThisWeek() {
        let cal = utc()
        let now = at(2026, 6, 13, cal: cal)
        let threeDaysAgo = at(2026, 6, 10, cal: cal)
        #expect(RelativeTimeFormatter.longString(for: threeDaysAgo, now: now, calendar: cal) == "il y a 3j")
    }

    @Test func long_weeks() {
        let cal = utc()
        let now = at(2026, 6, 13, cal: cal)
        #expect(RelativeTimeFormatter.longString(for: at(2026, 5, 28, cal: cal), now: now, calendar: cal) == "il y a 2sem")
    }

    @Test func long_months() {
        let cal = utc()
        let now = at(2026, 6, 13, cal: cal)
        #expect(RelativeTimeFormatter.longString(for: at(2026, 4, 5, cal: cal), now: now, calendar: cal) == "il y a 2 mois")
    }

    @Test func long_absolute_sameYear_omitsYear() {
        let cal = utc()
        let now = at(2026, 6, 13, cal: cal)
        let old = at(2026, 1, 4, cal: cal)
        let result = RelativeTimeFormatter.longString(for: old, now: now, calendar: cal)
        #expect(!result.contains("2026"))
        #expect(result.contains("4"))
    }

    @Test func long_absolute_differentYear_includesYear() {
        let cal = utc()
        let now = at(2026, 6, 13, cal: cal)
        let old = at(2024, 11, 4, cal: cal)
        #expect(RelativeTimeFormatter.longString(for: old, now: now, calendar: cal).contains("2024"))
    }

    // MARK: - Future / clock-drift guard (never crashes, never a negative count)

    @Test func futureDate_readsOneSecondShort_andJustNowLong() {
        let cal = utc()
        let now = at(2026, 6, 13, cal: cal)
        let future = now.addingTimeInterval(120)
        #expect(RelativeTimeFormatter.shortString(for: future, now: now) == "1sec")
        #expect(RelativeTimeFormatter.longString(for: future, now: now, calendar: cal) == "maintenant")
    }

    // MARK: - Last seen (profile presence label)

    @Test func lastSeen_underOneMinute_isOnline() {
        let now = Date(timeIntervalSince1970: 1_700_000_000)
        #expect(RelativeTimeFormatter.lastSeenString(for: now.addingTimeInterval(-30), now: now) == "En ligne")
    }

    @Test func lastSeen_futureIsOnline() {
        let now = Date(timeIntervalSince1970: 1_700_000_000)
        #expect(RelativeTimeFormatter.lastSeenString(for: now.addingTimeInterval(120), now: now) == "En ligne")
    }

    @Test func lastSeen_minutes() {
        let now = Date(timeIntervalSince1970: 1_700_000_000)
        #expect(RelativeTimeFormatter.lastSeenString(for: now.addingTimeInterval(-5 * 60), now: now) == "Vu il y a 5 min")
    }

    @Test func lastSeen_hoursSameDay() {
        let cal = utc()
        let now = at(2026, 6, 13, 12, 0, cal: cal)
        let earlier = at(2026, 6, 13, 9, 0, cal: cal)
        #expect(RelativeTimeFormatter.lastSeenString(for: earlier, now: now, calendar: cal) == "Vu il y a 3h")
    }

    @Test func lastSeen_yesterday_carriesClock() {
        let cal = utc()
        let now = at(2026, 6, 13, 12, 0, cal: cal)
        let yesterday = at(2026, 6, 12, 9, 30, cal: cal)
        #expect(RelativeTimeFormatter.lastSeenString(for: yesterday, now: now, calendar: cal).hasPrefix("Vu hier à "))
    }

    @Test func lastSeen_beforeYesterday_carriesClock() {
        let cal = utc()
        let now = at(2026, 6, 13, 12, 0, cal: cal)
        let before = at(2026, 6, 11, 9, 30, cal: cal)
        #expect(RelativeTimeFormatter.lastSeenString(for: before, now: now, calendar: cal).hasPrefix("Vu avant-hier à "))
    }

    @Test func lastSeen_olderDate_carriesDateAndClock() {
        let cal = utc()
        let now = at(2026, 6, 13, 12, 0, cal: cal)
        let old = at(2026, 6, 1, 9, 30, cal: cal)
        let result = RelativeTimeFormatter.lastSeenString(for: old, now: now, calendar: cal)
        #expect(result.hasPrefix("Vu le "))
        #expect(result.contains(" à "))
    }
}
