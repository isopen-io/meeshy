import XCTest
import MeeshySDK
@testable import Meeshy

/// La dernière position connue (#23175) : au-delà de 12 heures elle s'estompe (décision porteur du 2026-12-10), son âge
/// se dit dans la langue du système, et l'épingle prend le nom que l'annuaire connaît.
@MainActor
final class LocationKnownRulesTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    func test_fade_thresholdIsTwelveHours() {
        XCTAssertEqual(LocationKnownFade.threshold, 12 * 3600)
    }

    func test_fade_at11h59_isOpaque() {
        let at = now.addingTimeInterval(-(11 * 3600 + 59 * 60))

        XCTAssertFalse(LocationKnownFade.isFaded(at: at, now: now))
        XCTAssertEqual(LocationKnownFade.opacity(at: at, now: now), 1)
    }

    func test_fade_at12h01_isSemiTransparent() {
        let at = now.addingTimeInterval(-(12 * 3600 + 60))

        XCTAssertTrue(LocationKnownFade.isFaded(at: at, now: now))
        XCTAssertEqual(LocationKnownFade.opacity(at: at, now: now), LocationKnownFade.fadedOpacity)
        XCTAssertLessThan(LocationKnownFade.fadedOpacity, 1)
        XCTAssertGreaterThan(LocationKnownFade.fadedOpacity, 0, "l'épingle s'estompe, elle ne disparaît pas")
    }

    func test_pin_fadesWithTheSameRule() {
        let fresh = LocationKnownPin(id: "u", name: "Mina", avatarURL: nil, latitude: 1, longitude: 2,
                                     at: now.addingTimeInterval(-3600))
        let old = LocationKnownPin(id: "u", name: "Mina", avatarURL: nil, latitude: 1, longitude: 2,
                                   at: now.addingTimeInterval(-13 * 3600))

        XCTAssertEqual(fresh.opacity(now: now), 1)
        XCTAssertEqual(old.opacity(now: now), LocationKnownFade.fadedOpacity)
    }

    func test_age_isTheSystemRelativeFormatting_inTheGivenLocale() {
        let locale = Locale(identifier: "en_US")
        let formatter = RelativeDateTimeFormatter()
        formatter.locale = locale
        formatter.unitsStyle = .short
        formatter.dateTimeStyle = .numeric
        let at = now.addingTimeInterval(-3 * 3600)

        XCTAssertEqual(LocationKnownAge.text(since: at, now: now, locale: locale),
                       formatter.localizedString(for: at, relativeTo: now))
    }

    func test_age_aClockAhead_neverSaysTheFuture() {
        let locale = Locale(identifier: "en_US")

        XCTAssertEqual(LocationKnownAge.text(since: now.addingTimeInterval(120), now: now, locale: locale),
                       LocationKnownAge.text(since: now, now: now, locale: locale))
    }

    func test_pins_areNamedByTheDirectory_orStayAnonymous() {
        let known = [LocationKnownPosition(userId: "mina", latitude: 1, longitude: 2, at: now),
                     LocationKnownPosition(userId: "x", latitude: 3, longitude: 4, at: now)]
        let people = ["mina": CirclePerson(id: "mina", name: "Mina", username: "mina", avatarURL: "https://a/m.png")]

        let pins = LocationKnownPin.make(known, people: people)

        XCTAssertEqual(pins.map(\.name), ["Mina", BatteryAnnouncementWording.someoneClose])
        XCTAssertEqual(pins.first?.avatarURL, "https://a/m.png")
    }

    func test_sentLog_isPerAccount() {
        let defaults = UserDefaults(suiteName: "LocationKnownRulesTests.\(UUID().uuidString)")!
        var account = "a"
        let log = UserDefaultsLocationKnownSentLog(defaults: defaults, account: { account })

        log.insert("mina")
        XCTAssertTrue(log.contains("mina"))
        account = "b"
        XCTAssertFalse(log.contains("mina"), "un autre compte repart d'un journal vide")
        account = "a"
        log.remove("mina")
        XCTAssertFalse(log.contains("mina"))
    }
}
