import XCTest
import MeeshySDK
@testable import Meeshy

/// LE JOUR ET L'HEURE D'UNE POSITION (#25070) : « hier à 13:40 », « vendredi à 18:12 », « le 21/10/2027 à 10:20 » ; et
/// ce que la carte de position du fil dit sous son titre : en direct, l'âge du relevé ; fini, depuis quand.
@MainActor
final class LocationDayTimeTests: XCTestCase {

    private let french = Locale(identifier: "fr_FR")

    private var utc: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
        calendar.locale = Locale(identifier: "fr_FR")
        return calendar
    }

    private func day(_ year: Int, _ month: Int, _ day: Int, _ hour: Int, _ minute: Int) -> Date {
        utc.date(from: DateComponents(year: year, month: month, day: day, hour: hour, minute: minute)) ?? .distantPast
    }

    /// Le samedi 30 octobre 2027 à midi.
    private var now: Date { day(2027, 10, 30, 12, 0) }

    // MARK: - Le jour

    func test_kind_sameDay_isToday() {
        XCTAssertEqual(LocationDayTime.kind(of: day(2027, 10, 30, 0, 5), now: now, calendar: utc), .today)
    }

    func test_kind_theDayBefore_isYesterday_evenAFewMinutesAgo() {
        XCTAssertEqual(LocationDayTime.kind(of: day(2027, 10, 29, 23, 59), now: day(2027, 10, 30, 0, 10), calendar: utc),
                       .yesterday)
    }

    func test_kind_withinTheWeek_isTheWeekday() {
        XCTAssertEqual(LocationDayTime.kind(of: day(2027, 10, 27, 18, 12), now: now, calendar: utc), .weekday)
        XCTAssertEqual(LocationDayTime.kind(of: day(2027, 10, 24, 18, 12), now: now, calendar: utc), .weekday)
    }

    /// Une semaine plus tôt, le nom du jour serait ambigu : la date se dit.
    func test_kind_aWeekAgoOrMore_isTheDate() {
        XCTAssertEqual(LocationDayTime.kind(of: day(2027, 10, 23, 18, 12), now: now, calendar: utc), .date)
        XCTAssertEqual(LocationDayTime.kind(of: day(2026, 10, 21, 10, 20), now: now, calendar: utc), .date)
    }

    func test_kind_anInstantAheadOfTheClock_isToday() {
        XCTAssertEqual(LocationDayTime.kind(of: now.addingTimeInterval(3_600), now: now, calendar: utc), .today)
    }

    func test_text_weekday_namesTheDay_andTheTime() {
        let text = LocationDayTime.text(day(2027, 10, 29, 18, 12), now: day(2027, 11, 1, 9, 0), calendar: utc,
                                        locale: french)

        XCTAssertTrue(text.contains("vendredi"), text)
        XCTAssertTrue(text.contains("18:12"), text)
    }

    func test_text_date_saysTheNumericDate_andTheTime() {
        let text = LocationDayTime.text(day(2027, 10, 21, 10, 20), now: now, calendar: utc, locale: french)

        XCTAssertTrue(text.contains("21/10/2027"), text)
        XCTAssertTrue(text.contains("10:20"), text)
    }

    // MARK: - Depuis quand, sur la carte du fil

    private var sentAt: Date { now.addingTimeInterval(-3_600) }

    func test_since_aFixedPlace_datesFromTheMessage() {
        XCTAssertEqual(BubbleLocationSince.of(phase: nil, sentAt: sentAt, now: now), .since(sentAt))
    }

    func test_since_live_saysTheAgeOfTheLastReading() {
        let phase = BubbleLiveLocationPhase.live(until: now.addingTimeInterval(600), updatedAt: now.addingTimeInterval(-120))

        XCTAssertEqual(BubbleLocationSince.of(phase: phase, sentAt: sentAt, now: now), .live(age: 120))
    }

    func test_since_myOwnLiveCard_isLiveWithoutAnAge() {
        let phase = BubbleLiveLocationPhase.live(until: now.addingTimeInterval(600), updatedAt: nil)

        XCTAssertEqual(BubbleLocationSince.of(phase: phase, sentAt: sentAt, now: now), .live(age: nil))
    }

    func test_since_waitingForAReading_agesFromTheMessage() {
        let phase = BubbleLiveLocationPhase.waiting(until: now.addingTimeInterval(600))

        XCTAssertEqual(BubbleLocationSince.of(phase: phase, sentAt: sentAt, now: now), .live(age: 3_600))
    }

    /// Le message est le seul endroit où la date du dernier relevé persiste.
    func test_since_ended_datesFromTheMessage() {
        XCTAssertEqual(BubbleLocationSince.of(phase: .ended, sentAt: sentAt, now: now), .since(sentAt))
    }

    func test_ageSeconds_secondsThenMinutesThenHoursAndMinutes() {
        XCTAssertEqual(BubbleLocationSince.ageSeconds(30.6), 30)
        XCTAssertEqual(BubbleLocationSince.ageSeconds(0.2), 1, "un relevé à l'instant a au moins une seconde")
        XCTAssertEqual(BubbleLocationSince.ageSeconds(125), 120, "au-delà d'une minute, les secondes se taisent")
        XCTAssertEqual(BubbleLocationSince.ageSeconds(7 * 3_600 + 15 * 60 + 42), 7 * 3_600 + 15 * 60)
    }

    func test_detail_joinsWhenAndTheDistance() {
        let detail = BubbleLocationSince.since(sentAt).detail(distance: "1,2 km", now: now, calendar: utc, locale: french)

        XCTAssertTrue(detail.hasSuffix(" · 1,2 km"), detail)
        XCTAssertTrue(detail.contains("11:00"), detail)
    }

    func test_detail_live_saysTheReadingAge() {
        let detail = BubbleLocationSince.live(age: 7 * 3_600 + 15 * 60).detail(distance: nil, now: now, calendar: utc,
                                                                               locale: french)

        XCTAssertEqual(detail.filter(\.isNumber), "715", detail)
    }
}
