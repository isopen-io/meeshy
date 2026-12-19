import XCTest
import MeeshySDK
@testable import Meeshy

/// Ce qui se montre du mode de déplacement (#18742), la règle des trois plateformes : rien sans état, rien passé
/// `expiresAt` ; moins d'une heure, la durée en minutes (au moins une) ; une heure ou plus en mouvement, heures et
/// minutes ; une heure ou plus immobile, l'heure de début au format de la langue du lecteur, avec le jour si ce n'est pas
/// aujourd'hui. Une phrase et une icône par mode ; l'avertissement d'appel ne dit jamais « conduit ».
@MainActor
final class MotionDisplayTests: XCTestCase {

    private let since = Date(timeIntervalSince1970: 1_800_000_000)
    private let paris = TimeZone(identifier: "Europe/Paris")!

    private func state(_ mode: MotionMode, expiresIn: TimeInterval = 1_800) -> MotionState {
        MotionState(userId: "peer", mode: mode, since: since, expiresAt: since.addingTimeInterval(expiresIn))
    }

    private func after(_ minutes: Double) -> Date { since.addingTimeInterval(minutes * 60) }

    func test_visible_nothingWithoutAState_orPastItsExpiry() {
        XCTAssertNil(MotionDisplay.visible(nil, at: since))
        XCTAssertNil(MotionDisplay.visible(state(.walking, expiresIn: 60), at: after(1)))
        XCTAssertEqual(MotionDisplay.visible(state(.walking), at: since), state(.walking))
    }

    func test_elapsed_underAnHour_isWholeMinutes_neverZero_forEveryMode() {
        for mode in MotionMode.allCases {
            XCTAssertEqual(MotionDisplay.elapsed(mode: mode, since: since, now: after(0.2)), .minutes(1))
            XCTAssertEqual(MotionDisplay.elapsed(mode: mode, since: since, now: after(10.7)), .minutes(10))
            XCTAssertEqual(MotionDisplay.elapsed(mode: mode, since: since, now: after(59.9)), .minutes(59))
            XCTAssertEqual(MotionDisplay.elapsed(mode: mode, since: since, now: after(-3)), .minutes(1))
        }
    }

    func test_elapsed_fromAnHourMoving_isHoursAndMinutes() {
        XCTAssertEqual(MotionDisplay.elapsed(mode: .automotive, since: since, now: after(60)), .hours(1, minutes: 0))
        XCTAssertEqual(MotionDisplay.elapsed(mode: .walking, since: since, now: after(80)), .hours(1, minutes: 20))
    }

    func test_elapsed_fromAnHourStill_isTheStartClock() {
        XCTAssertEqual(MotionDisplay.elapsed(mode: .stationary, since: since, now: after(60)), .clock(since))
        XCTAssertEqual(MotionDisplay.elapsed(mode: .stationary, since: since, now: after(14 * 60)), .clock(since))
    }

    func test_clock_addsTheDay_whenTheStartIsNotToday() {
        let locale = Locale(identifier: "fr_FR")
        let today = MotionDisplay.clock(since, now: after(90), locale: locale, timeZone: paris)
        let yesterday = MotionDisplay.clock(since, now: after(26 * 60), locale: locale, timeZone: paris)
        XCTAssertNotEqual(today, yesterday)
        XCTAssertGreaterThan(yesterday.count, today.count)
    }

    func test_headline_saysTheModeAndTheMinutes() {
        let locale = Locale(identifier: "fr_FR")
        let walking = MotionWording.headline(state(.walking), now: after(10), locale: locale, timeZone: paris)
        let driving = MotionWording.headline(state(.automotive), now: after(10), locale: locale, timeZone: paris)
        XCTAssertTrue(walking.contains("10"))
        XCTAssertNotEqual(walking, driving)
    }

    func test_headline_movingPastAnHour_saysHoursAndMinutes() {
        let driving = MotionWording.headline(state(.automotive, expiresIn: 7_200), now: after(80),
                                             locale: Locale(identifier: "fr_FR"), timeZone: paris)
        XCTAssertTrue(driving.contains("1"))
        XCTAssertTrue(driving.contains("20"))
    }

    func test_headline_stillPastAnHour_saysTheStartClock() {
        let locale = Locale(identifier: "fr_FR")
        let clock = MotionDisplay.clock(since, now: after(90), locale: locale, timeZone: paris)
        let still = MotionWording.headline(state(.stationary, expiresIn: 21_600), now: after(90), locale: locale, timeZone: paris)
        XCTAssertTrue(still.contains(clock))
    }

    func test_everyMode_hasItsOwnSentenceAndIcon() {
        let locale = Locale(identifier: "fr_FR")
        let sentences = Set(MotionMode.allCases.map { MotionWording.headline(state($0), now: after(5), locale: locale, timeZone: paris) })
        let icons = Set(MotionMode.allCases.map(MotionWording.iconName(for:)))
        XCTAssertEqual(sentences.count, MotionMode.allCases.count)
        XCTAssertEqual(icons.count, MotionMode.allCases.count)
    }

    func test_drivingWarning_neverSaysTheyAreDriving() {
        let title = MotionWording.drivingWarningTitle(name: "Awa")
        XCTAssertTrue(title.contains("Awa"))
        XCTAssertFalse(title.lowercased().contains("conduit"))
    }
}
