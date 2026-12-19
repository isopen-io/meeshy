import XCTest
import MeeshySDK
@testable import Meeshy

/// Ce qui se montre des pas du jour d'un Sang (#18750) : rien sans état, passé `expiresAt`, ni quand son jour n'est plus
/// « aujourd'hui » chez lui ; les nombres au format de la locale du LECTEUR ; une voix qui nomme la personne. Les
/// attendus ne dépendent pas de la langue du poste : ils lisent les nombres dans la phrase, jamais la phrase entière.
@MainActor
final class DailyActivityDisplayTests: XCTestCase {

    private let clock = Date(timeIntervalSince1970: 1_800_000_000)
    private let english = Locale(identifier: "en_US")
    private let french = Locale(identifier: "fr_FR")

    private func state(distance: Int? = 4_200, expiresIn: TimeInterval = 10 * 3_600) -> DailyActivityState {
        DailyActivityState(userId: "peer", day: "2027-01-15", steps: 6_400, distanceMeters: distance,
                           updatedAt: clock.addingTimeInterval(-600), expiresAt: clock.addingTimeInterval(expiresIn))
    }

    // MARK: - Visible

    func test_visible_withoutAState_showsNothing() {
        XCTAssertNil(DailyActivityDisplay.visible(nil, at: clock))
    }

    func test_visible_todayForTheSender_showsTheState() {
        XCTAssertEqual(DailyActivityDisplay.visible(state(), at: clock), state())
    }

    func test_visible_pastExpiry_showsNothing() {
        XCTAssertNil(DailyActivityDisplay.visible(state(expiresIn: -1), at: clock))
    }

    func test_visible_inTheGraceAfterTheSendersMidnight_showsNothing() {
        let duringGrace = state(expiresIn: DailyActivityContract.graceAfterMidnight - 60)

        XCTAssertNil(DailyActivityDisplay.visible(duringGrace, at: clock), "son jour n'est plus « aujourd'hui » chez lui")
    }

    // MARK: - Nombres au format du lecteur

    func test_steps_useTheReadersGroupingSeparator() {
        XCTAssertEqual(DailyActivityDisplay.steps(6_400, locale: english), "6,400")
        let frenchSteps = DailyActivityDisplay.steps(6_400, locale: french)
        XCTAssertNotEqual(frenchSteps, "6,400")
        XCTAssertEqual(frenchSteps.filter(\.isNumber), "6400")
    }

    func test_distance_isInKilometers_withOneDecimal() {
        XCTAssertEqual(DailyActivityDisplay.distance(4_200, locale: english, spelledOut: false), "4.2 km")
        XCTAssertTrue(DailyActivityDisplay.distance(4_200, locale: french, spelledOut: false).contains("4,2"))
        XCTAssertTrue(DailyActivityDisplay.distance(4_000, locale: english, spelledOut: false).contains("4.0"))
    }

    func test_distance_spelledOut_forVoiceOver() {
        let spoken = DailyActivityDisplay.distance(4_200, locale: english, spelledOut: true)

        XCTAssertTrue(spoken.contains("kilomet"), "« 4.2 kilometers », reçu « \(spoken) »")
    }

    // MARK: - Les mots

    func test_headline_carriesStepsAndDistance_inTheReadersFormat() {
        let headline = DailyActivityWording.headline(state(), locale: english)

        XCTAssertTrue(headline.contains("6,400"), headline)
        XCTAssertTrue(headline.contains("4.2 km"), headline)
        XCTAssertFalse(headline.contains("%"))
    }

    func test_headline_withoutDistance_carriesTheStepsAlone() {
        let headline = DailyActivityWording.headline(state(distance: nil), locale: english)

        XCTAssertTrue(headline.contains("6,400"), headline)
        XCTAssertFalse(headline.contains("km"))
        XCTAssertFalse(headline.contains("%"))
    }

    func test_accessibility_namesThePerson_andSpellsTheDistance() {
        let spoken = DailyActivityWording.accessibility(state(), name: "Awa", locale: english)

        XCTAssertTrue(spoken.contains("Awa"))
        XCTAssertTrue(spoken.contains("6,400"))
        XCTAssertTrue(spoken.contains(DailyActivityDisplay.distance(4_200, locale: english, spelledOut: true)))
        XCTAssertFalse(spoken.contains("%"))
    }

    func test_accessibility_withoutAName_isNeverAnIdentifier() {
        let spoken = DailyActivityWording.accessibility(state(), name: nil, locale: english)

        XCTAssertFalse(spoken.contains("peer"))
        XCTAssertTrue(spoken.contains("6,400"))
        XCTAssertFalse(spoken.contains("%"))
    }

    func test_shareTitle_namesThePerson_orFallsBackWithoutOne() {
        XCTAssertTrue(DailyActivityWording.shareTitle(name: "Awa").contains("Awa"))
        XCTAssertNotEqual(DailyActivityWording.shareTitle(name: nil), DailyActivityWording.shareTitle(name: "Awa"))
        XCTAssertEqual(DailyActivityWording.shareTitle(name: ""), DailyActivityWording.shareTitle(name: nil))
    }
}
