import XCTest
import MeeshySDK
@testable import Meeshy

/// Ce qui se montre de « Dispo pour un appel » (#18743), en fonctions pures : rien sans statut ni passé `until`, l'heure
/// de fin au format et dans le fuseau du LECTEUR, « minuit » quand la fin tombe à minuit chez lui, et la fenêtre
/// provisoire que la pose montre avant l'accusé (« 1 heure », « ce soir » jusqu'à minuit local, jamais plus de 12 h).
@MainActor
final class CallAvailabilityDisplayTests: XCTestCase {

    private let paris = TimeZone(identifier: "Europe/Paris")!
    private let french = Locale(identifier: "fr_FR")
    private let american = Locale(identifier: "en_US")

    private func instant(_ iso: String) -> Date {
        WireDate.date(from: iso)!
    }

    private func state(until: String) -> CallAvailabilityState {
        CallAvailabilityState(userId: "peer", since: instant("2026-12-04T16:30:00.000Z"), until: instant(until))
    }

    func test_visible_noState_showsNothing() {
        XCTAssertNil(CallAvailabilityDisplay.visible(nil, at: instant("2026-12-04T17:00:00.000Z")))
    }

    func test_visible_beforeUntil_showsTheState_andFromUntilOn_nothing() {
        let held = state(until: "2026-12-04T17:30:00.000Z")
        XCTAssertEqual(CallAvailabilityDisplay.visible(held, at: instant("2026-12-04T17:29:59.000Z")), held)
        XCTAssertNil(CallAvailabilityDisplay.visible(held, at: instant("2026-12-04T17:30:00.000Z")))
    }

    func test_clock_readsTheReadersFormat_andZone() {
        let until = instant("2026-12-04T17:30:00.000Z")
        XCTAssertEqual(CallAvailabilityDisplay.clock(until, locale: french, timeZone: paris), "18:30")
        XCTAssertTrue(CallAvailabilityDisplay.clock(until, locale: american, timeZone: paris).hasPrefix("6:30"))
    }

    func test_endsAtMidnight_onlyWhenItIsMidnightForTheReader() {
        let parisMidnight = instant("2026-12-04T23:00:00.000Z")
        XCTAssertTrue(CallAvailabilityDisplay.endsAtMidnight(parisMidnight, timeZone: paris))
        XCTAssertFalse(CallAvailabilityDisplay.endsAtMidnight(parisMidnight, timeZone: TimeZone(identifier: "UTC")!))
        XCTAssertFalse(CallAvailabilityDisplay.endsAtMidnight(instant("2026-12-04T23:01:00.000Z"), timeZone: paris))
    }

    func test_provisionalWindow_hour_isOneHourFromNow() {
        let now = instant("2026-12-04T16:30:00.000Z")
        let window = CallAvailabilityDisplay.provisionalWindow(.hour, now: now, timeZone: paris)
        XCTAssertEqual(window.since, now)
        XCTAssertEqual(window.until, now.addingTimeInterval(3_600))
    }

    func test_provisionalWindow_evening_endsAtLocalMidnight() {
        let now = instant("2026-12-04T16:30:00.000Z")
        let window = CallAvailabilityDisplay.provisionalWindow(.evening, now: now, timeZone: paris)
        XCTAssertEqual(window.until, instant("2026-12-04T23:00:00.000Z"))
    }

    func test_provisionalWindow_evening_neverMoreThanTwelveHours() {
        let now = instant("2026-12-03T23:30:00.000Z")
        let window = CallAvailabilityDisplay.provisionalWindow(.evening, now: now, timeZone: paris)
        XCTAssertEqual(window.until, now.addingTimeInterval(CallAvailabilityContract.eveningMax))
    }

    func test_offersEvening_afternoonAndEvening_offered() {
        XCTAssertTrue(CallAvailabilityDisplay.offersEvening(now: instant("2026-12-04T11:00:00.000Z"), timeZone: paris))
        XCTAssertTrue(CallAvailabilityDisplay.offersEvening(now: instant("2026-12-04T22:30:00.000Z"), timeZone: paris))
    }

    func test_offersEvening_nightAndMorning_hidden() {
        XCTAssertFalse(CallAvailabilityDisplay.offersEvening(now: instant("2026-12-04T23:05:00.000Z"), timeZone: paris))
        XCTAssertFalse(CallAvailabilityDisplay.offersEvening(now: instant("2026-12-04T07:00:00.000Z"), timeZone: paris))
    }

    @MainActor
    func test_ownLine_and_readerLine_carryTheClock() {
        let until = instant("2026-12-04T17:30:00.000Z")
        let now = instant("2026-12-04T16:30:00.000Z")
        XCTAssertTrue(CallAvailabilityWording.readerLine(until: until, now: now, locale: french, timeZone: paris).contains("18:30"))
        XCTAssertTrue(CallAvailabilityWording.ownLine(until: until, now: now, locale: french, timeZone: paris).contains("18:30"))
    }

    @MainActor
    func test_pillLabel_namesThePerson_orNoOne_neverAnId() {
        XCTAssertTrue(CallAvailabilityWording.pillLabel(name: "Awa").contains("Awa"))
        XCTAssertFalse(CallAvailabilityWording.pillLabel(name: nil).isEmpty)
        XCTAssertEqual(CallAvailabilityWording.pillLabel(name: ""), CallAvailabilityWording.pillLabel(name: nil))
    }
}

/// Le push de « Dispo pour un appel » (#18743) : composé et traduit par la passerelle, le client ne lit que son type et
/// la personne nommée.
final class CallAvailabilityPushTests: XCTestCase {

    func test_init_readsThePoseAndTheEnd() {
        XCTAssertEqual(CallAvailabilityPush(userInfo: ["type": "call_availability", "userId": "peer"])?.kind, .available)
        XCTAssertEqual(CallAvailabilityPush(userInfo: ["type": "call_availability_ended", "userId": "peer"])?.kind, .ended)
        XCTAssertEqual(CallAvailabilityPush(userInfo: ["type": "call_availability", "userId": "peer"])?.userId, "peer")
    }

    func test_init_anotherPush_orNoPerson_isNone() {
        XCTAssertNil(CallAvailabilityPush(userInfo: ["type": "circle_signal", "userId": "peer"]))
        XCTAssertNil(CallAvailabilityPush(userInfo: ["type": "call_availability", "userId": ""]))
        XCTAssertNil(CallAvailabilityPush(userInfo: ["type": "call_availability"]))
    }

    func test_tap_userId_isReadForThePoseAndTheEnd_only() {
        XCTAssertEqual(CallAvailabilityPushTap.userId(of: NotificationPayload(userInfo: ["type": "call_availability", "userId": "peer"])), "peer")
        XCTAssertEqual(CallAvailabilityPushTap.userId(of: NotificationPayload(userInfo: ["type": "call_availability_ended", "userId": "peer"])), "peer")
        XCTAssertNil(CallAvailabilityPushTap.userId(of: NotificationPayload(userInfo: ["type": "call_availability"])))
        XCTAssertNil(CallAvailabilityPushTap.userId(of: NotificationPayload(userInfo: ["type": "new_message", "userId": "peer"])))
    }
}
