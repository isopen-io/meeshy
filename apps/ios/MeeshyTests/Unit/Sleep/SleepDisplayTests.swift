import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// Ce qui se montre du sommeil (#18740) : rien sans état, rien passé `expiresAt`, l'heure au format court de la langue
/// du lecteur, dans son fuseau ; l'annonce dit le nom et l'heure du réveil, ou « un proche ».
@MainActor
final class SleepDisplayTests: XCTestCase {

    private let since = Date(timeIntervalSince1970: 1_800_000_000)
    private let paris = TimeZone(identifier: "Europe/Paris")!

    private func state(_ value: SleepStateValue, expiresIn: TimeInterval = 3_600) -> SleepState {
        SleepState(userId: "peer", state: value, since: since, source: .inferred, expiresAt: since.addingTimeInterval(expiresIn))
    }

    func test_visible_nothingWithoutAState_orPastItsExpiry() {
        XCTAssertNil(SleepDisplay.visible(nil, at: since))
        XCTAssertNil(SleepDisplay.visible(state(.asleep, expiresIn: 60), at: since.addingTimeInterval(60)))
        XCTAssertEqual(SleepDisplay.visible(state(.asleep), at: since), state(.asleep))
    }

    func test_clock_followsTheReadersLocale_andTimeZone() {
        let french = SleepDisplay.clock(since, locale: Locale(identifier: "fr_FR"), timeZone: paris)
        let american = SleepDisplay.clock(since, locale: Locale(identifier: "en_US"), timeZone: paris)
        let tokyo = SleepDisplay.clock(since, locale: Locale(identifier: "fr_FR"), timeZone: TimeZone(identifier: "Asia/Tokyo")!)
        XCTAssertNotEqual(french, american)
        XCTAssertNotEqual(french, tokyo)
    }

    func test_headline_saysTheStateAndItsStart() {
        let locale = Locale(identifier: "fr_FR")
        let clock = SleepDisplay.clock(since, locale: locale, timeZone: paris)
        let asleep = SleepWording.headline(state(.asleep), locale: locale, timeZone: paris)
        let awake = SleepWording.headline(state(.awake), locale: locale, timeZone: paris)
        XCTAssertTrue(asleep.contains(clock))
        XCTAssertTrue(awake.contains(clock))
        XCTAssertNotEqual(asleep, awake)
    }

    func test_pillLabel_namesThePerson_orSaysSomeoneClose_withTheWakeTime() {
        let locale = Locale(identifier: "fr_FR")
        let clock = SleepDisplay.clock(since, locale: locale, timeZone: paris)
        let named = SleepWording.pillLabel(name: "Awa", wokeAt: since, locale: locale, timeZone: paris)
        let anonymous = SleepWording.pillLabel(name: nil, wokeAt: since, locale: locale, timeZone: paris)
        XCTAssertTrue(named.contains("Awa"))
        XCTAssertTrue(named.contains(clock))
        XCTAssertTrue(anonymous.contains(clock))
        XCTAssertFalse(anonymous.contains("Awa"))
    }

    func test_iconNames_sayTheState() {
        XCTAssertEqual(SleepWording.iconName(for: .asleep), "moon.zzz.fill")
        XCTAssertEqual(SleepWording.iconName(for: .awake), "sun.horizon.fill")
        XCTAssertNotEqual(SleepWording.manualLabel(.asleep), SleepWording.manualLabel(.awake))
    }

    func test_liveState_servesTheCachedState_andNothingOnceExpired() {
        let now = Date()
        let live = SleepState(userId: "peer", state: .asleep, since: now.addingTimeInterval(-600), source: .inferred,
                              expiresAt: now.addingTimeInterval(3_600))
        let expired = SleepState(userId: "peer", state: .awake, since: now.addingTimeInterval(-7_200), source: .manual,
                                 expiresAt: now.addingTimeInterval(-60))
        let states = CurrentValueSubject<[String: SleepState], Never>(["peer": live])
        var received: [SleepState?] = []
        let cancellable = SleepLiveState.stream(of: "peer", in: states.eraseToAnyPublisher()).sink { received.append($0) }
        states.send(["peer": expired])
        states.send([:])
        cancellable.cancel()
        XCTAssertEqual(received.first??.state, .asleep)
        XCTAssertEqual(received.count, 2)
        XCTAssertNil(received.last ?? nil)
    }
}
