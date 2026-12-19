import XCTest
import MeeshySDK
@testable import Meeshy

/// La feuille « Partager ma position » (#24829) : la liste défile seule, la durée et « Partager » restent en bas.
final class ShareMyLocationSheetLayoutTests: XCTestCase {

    func test_of_severalPeople_listsThemAndPinsTheActionBar() {
        let layout = ShareMyLocationSheetLayout.of(recipientCount: 12, isSharing: false, isDenied: false, choosingPoint: false)

        XCTAssertEqual(layout, .form(listsPeople: true))
        XCTAssertTrue(layout.pinsActionBar)
    }

    func test_of_onePerson_keepsTheShortFormAndStillPinsTheActionBar() {
        let layout = ShareMyLocationSheetLayout.of(recipientCount: 1, isSharing: false, isDenied: false, choosingPoint: false)

        XCTAssertEqual(layout, .form(listsPeople: false))
        XCTAssertTrue(layout.pinsActionBar)
    }

    func test_of_sharingAlready_showsTheStopWithoutTheActionBar() {
        let layout = ShareMyLocationSheetLayout.of(recipientCount: 1, isSharing: true, isDenied: true, choosingPoint: false)

        XCTAssertEqual(layout, .sharing)
        XCTAssertFalse(layout.pinsActionBar)
    }

    func test_of_positionDenied_showsTheStateBlockWithoutTheActionBar() {
        let layout = ShareMyLocationSheetLayout.of(recipientCount: 3, isSharing: false, isDenied: true, choosingPoint: false)

        XCTAssertEqual(layout, .denied)
        XCTAssertFalse(layout.pinsActionBar)
    }

    func test_of_deniedButChoosingAPoint_returnsToTheFormWithItsBar() {
        let layout = ShareMyLocationSheetLayout.of(recipientCount: 3, isSharing: false, isDenied: true, choosingPoint: true)

        XCTAssertEqual(layout, .form(listsPeople: true))
        XCTAssertTrue(layout.pinsActionBar)
    }

    // MARK: - Le résumé des réglages

    func test_summary_withOptionsOffered_saysPrecisionThenWhatIsOn() {
        let parts = ShareMyLocationSettingsSummary.parts(precision: .neighborhood, notify: true, battery: true, offersOptions: true)

        XCTAssertEqual(parts, [.precision(.neighborhood), .notify, .battery])
    }

    func test_summary_saysNothingOfAnOptionThatIsOff() {
        let parts = ShareMyLocationSettingsSummary.parts(precision: .city, notify: false, battery: false, offersOptions: true)

        XCTAssertEqual(parts, [.precision(.city)])
    }

    func test_summary_withoutOptionsServed_saysOnlyThePrecision() {
        let parts = ShareMyLocationSettingsSummary.parts(precision: .exact, notify: true, battery: true, offersOptions: false)

        XCTAssertEqual(parts, [.precision(.exact)])
    }

    // MARK: - Les durées de la barre

    func test_durationChips_offerOneHourEightHoursAndUntilStopped_inThatOrder() {
        let ids = ShareMyLocationDurationChips.terms.map(ShareMyLocationTermRule.id(of:))

        XCTAssertEqual(ids, ["60", "480", ShareMyLocationTermRule.untilStoppedID])
    }

    func test_durationChips_untilStoppedIsOnlyEnabledWhenTheRuleOpensIt() {
        XCTAssertFalse(ShareMyLocationDurationChips.isEnabled(.untilStopped, opensUntilStopped: false))
        XCTAssertTrue(ShareMyLocationDurationChips.isEnabled(.untilStopped, opensUntilStopped: true))
        XCTAssertTrue(ShareMyLocationDurationChips.isEnabled(.bounded(.oneHour), opensUntilStopped: false))
    }

    func test_durationChips_boundedTitleSaysItsHours() {
        let title = ShareMyLocationDurationChips.title(of: .bounded(.eightHours), locale: Locale(identifier: "fr_FR"))

        XCTAssertTrue(title.contains("8"), title)
    }
}
