import XCTest
import MeeshySDK
@testable import Meeshy

/// La feuille « Partager ma position » (#24829) : la liste défile seule, la durée et « Partager » restent en bas.
@MainActor
final class ShareMyLocationSheetLayoutTests: XCTestCase {

    func test_of_severalPeople_listsThemAndPinsTheActionBar() {
        let layout = ShareMyLocationSheetLayout.of(recipientCount: 12, isSharing: false, isDenied: false, choosingPoint: false)

        XCTAssertEqual(layout, .form(listsPeople: true))
        XCTAssertTrue(layout.pinsActionBar)
    }

    /// « Gérer » (#25032) : la liste et sa recherche s'ouvrent toujours, même sur une personne ou sur personne.
    func test_of_searchingThePlatform_alwaysListsPeople() {
        XCTAssertEqual(ShareMyLocationSheetLayout.of(recipientCount: 1, isSharing: false, isDenied: false,
                                                     choosingPoint: false, searchesPlatform: true),
                       .form(listsPeople: true))
        XCTAssertEqual(ShareMyLocationSheetLayout.of(recipientCount: 0, isSharing: false, isDenied: false,
                                                     choosingPoint: false, searchesPlatform: true),
                       .form(listsPeople: true))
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

    // MARK: - Les explications derrière leur (i) (#24855)

    func test_notes_eachAnswersItsOwnQuestion_soThreeInfoButtonsAreTellApartByEar() {
        let questions = [
            ShareMyLocationNotes.visibility(names: ["Ana"], precision: .neighborhood, locale: Locale(identifier: "fr_FR")).question,
            ShareMyLocationNotes.notify(count: 1).question,
            ShareMyLocationNotes.battery.question,
        ]

        XCTAssertEqual(Set(questions).count, questions.count, "\(questions)")
        XCTAssertFalse(questions.contains(where: \.isEmpty))
    }

    func test_visibilityNote_saysWhatTheChosenPrecisionShows() {
        let locale = Locale(identifier: "fr_FR")
        let note = ShareMyLocationNotes.visibility(names: ["Ana"], precision: .city, locale: locale)

        XCTAssertEqual(note.text, ShareMyLocationCopy.visibleWithin(names: ["Ana"],
                                                                   meters: LocationMapRules.visibleRadiusMeters(for: .city), locale: locale))
    }

    func test_optionNotes_carryTheDetailThatUsedToSitUnderEachRow() {
        XCTAssertEqual(ShareMyLocationNotes.notify(count: 3).text, ShareMyLocationCopy.notifyDetail(count: 3))
        XCTAssertEqual(ShareMyLocationNotes.battery.text, ShareMyLocationCopy.batteryDetail)
    }

    func test_settingsSheet_keepsItsExplanationsBehindTheInfoButtons() throws {
        let source = try settingsSheetSource()

        XCTAssertFalse(source.contains("subtitle:"), "une explication est revenue sous une option des réglages")
        XCTAssertFalse(source.contains("MeeshyNote(ShareMyLocationCopy.visibleWithin"), "le rayon visible est revenu en clair")
        XCTAssertTrue(source.contains("ShareMyLocationNotes.visibility("))
        XCTAssertTrue(source.contains("ShareMyLocationNotes.notify("))
        XCTAssertTrue(source.contains("ShareMyLocationNotes.battery"))
    }

    private func settingsSheetSource() throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/SharedLocation/Map/ShareMyLocationSheet.swift")
        let file = try String(contentsOf: url, encoding: .utf8)
        let start = try XCTUnwrap(file.range(of: "struct ShareMyLocationSettingsSheet"))
        let end = try XCTUnwrap(file.range(of: "struct ShareMyLocationNotedToggle", range: start.upperBound..<file.endIndex))
        return String(file[start.lowerBound..<end.lowerBound])
    }
}
