import XCTest
import MeeshySDK
@testable import Meeshy

/// Ce qui se montre de l'heure d'un Ami (#18739) — rien sans fuseau, rien quand son heure est la mienne À L'INSTANT,
/// sinon l'heure à la minute et le décalage — et le réglage « Partager mon heure locale avec mes Amis », posé tout de
/// suite et rendu à l'échec.
@MainActor
final class LocalTimeDisplayAndSettingsTests: XCTestCase {

    /// 2026-07-02 13:46:40 UTC : Paris à UTC+2, Tokyo à UTC+9, Londres à UTC+1.
    private let summer = Date(timeIntervalSince1970: 1_783_000_000)
    /// 2026-12-23 04:26:40 UTC : Londres et Abidjan à UTC+0.
    private let winter = Date(timeIntervalSince1970: 1_798_000_000)
    private let english = Locale(identifier: "en_US_POSIX")

    // MARK: - La règle d'affichage

    func test_line_noServedZone_showsNothing() {
        XCTAssertNil(LocalTimeDisplay.line(theirs: nil, mine: "Europe/Paris", at: summer, locale: english))
    }

    func test_line_sameOffsetNow_showsNothing() {
        XCTAssertNil(LocalTimeDisplay.line(theirs: "Europe/Berlin", mine: "Europe/Paris", at: summer, locale: english))
        XCTAssertNil(LocalTimeDisplay.line(theirs: "Africa/Abidjan", mine: "Europe/London", at: winter, locale: english))
    }

    func test_line_differentOffsetNow_saysTheirTimeAndOffset() throws {
        let line = try XCTUnwrap(LocalTimeDisplay.line(theirs: "Asia/Tokyo", mine: "Europe/Paris", at: summer, locale: english))
        XCTAssertEqual(line.offset, "UTC+9")
        XCTAssertTrue(line.clock.contains("10:46"), line.clock)
    }

    func test_line_theSamePairDiffersInSummerOnly() {
        XCTAssertNotNil(LocalTimeDisplay.line(theirs: "Africa/Abidjan", mine: "Europe/London", at: summer, locale: english))
        XCTAssertNil(LocalTimeDisplay.line(theirs: "Africa/Abidjan", mine: "Europe/London", at: winter, locale: english))
    }

    func test_line_anUnreadableZone_showsNothing() {
        XCTAssertNil(LocalTimeDisplay.line(theirs: "Mars/Olympus", mine: "Europe/Paris", at: summer, locale: english))
    }

    func test_wording_carriesTheClockTheNameAndTheOffset() {
        let line = LocalTimeDisplay.Line(clock: "3:10 AM", offset: "UTC+9")
        XCTAssertTrue(LocalTimeWording.headerLine(clock: line.clock, name: "Awa").contains("3:10 AM"))
        XCTAssertTrue(LocalTimeWording.headerLine(clock: line.clock, name: "Awa").contains("Awa"))
        XCTAssertTrue(LocalTimeWording.detailValue(line).contains("UTC+9"))
        XCTAssertTrue(LocalTimeWording.pillLabel(name: "Awa", timeZone: "America/New_York").contains("New York"))
    }

    // MARK: - Le réglage

    private func makeSharing() -> (LocalTimeSharingSettingsViewModel, MockLocalTimeService) {
        let service = MockLocalTimeService()
        return (LocalTimeSharingSettingsViewModel(service: service), service)
    }

    func test_load_showsTheServedSharing() async {
        let (sut, service) = makeSharing()
        service.emitterSettingsResult = .success(LocalTimeEmitterSettings(sharingEnabled: false))
        await sut.load()
        XCTAssertEqual(sut.sharingEnabled, false)
    }

    func test_load_failure_showsNoToggle() async {
        let (sut, service) = makeSharing()
        service.emitterSettingsResult = .failure(URLError(.notConnectedToInternet))
        await sut.load()
        XCTAssertNil(sut.sharingEnabled)
    }

    func test_setSharing_putsTheChoice() async {
        let (sut, service) = makeSharing()
        await sut.load()
        await sut.setSharing(false)
        XCTAssertEqual(sut.sharingEnabled, false)
        XCTAssertEqual(service.updateEmitterSettingsCalls, [false])
    }

    func test_setSharing_failure_restoresThePreviousChoice_andSaysIt() async {
        let (sut, service) = makeSharing()
        await sut.load()
        service.updateEmitterSettingsResult = .failure(URLError(.timedOut))
        await sut.setSharing(false)
        XCTAssertEqual(sut.sharingEnabled, true)
        XCTAssertEqual(sut.notice, LocalTimeWording.saveFailed)
    }
}
