import XCTest
@testable import Meeshy

/// « Cercles » (#13938) reste une valeur de `PeopleTab` : sa route mène à « Mes cercles » (#21587), que la vue
/// Amis ouvre par sa tuile. Le hub ne garde qu'Appels et Clavier.
@MainActor
final class PeopleTabCirclesTests: XCTestCase {

    func test_circlesIsTheFourthTab_theOthersKeepTheirRank() {
        XCTAssertEqual(PeopleTab.allCases, [.calls, .keypad, .contacts, .circles])
    }

    func test_circlesHasATitleAndAnIcon() {
        XCTAssertFalse(PeopleTab.circles.title.isEmpty)
        XCTAssertFalse(PeopleTab.circles.icon.isEmpty)
    }

    func test_theRouteToCirclesIsTitledLikeTheTab() {
        XCTAssertEqual(Route.contacts(.circles).displayTitle, PeopleTab.circles.title)
    }

    // MARK: - Le hub ne garde qu'Appels et Clavier (#21587)

    func test_hubKeepsOnlyCallsAndKeypad() {
        XCTAssertEqual(PeopleTab.hubTabs, [.calls, .keypad])
    }

    // MARK: - Le rail de « Mes cercles »

    func test_railSections_raisesFirst_thenOneLevelPerSection() {
        XCTAssertEqual(
            CirclesViewModel.railSections(hasRaises: true, levels: [.blood, .friend]),
            [.raises, .level(.blood), .level(.friend)]
        )
        XCTAssertEqual(CirclesViewModel.railSections(hasRaises: false, levels: [.close]), [.level(.close)])
    }

    func test_circlesSectionKeys_nameTheAccessibilityIdentifiers() {
        XCTAssertEqual(CirclesSection.raises.key, "raises")
        XCTAssertEqual(CirclesSection.level(.acquaintance).key, "acquaintance")
    }
}
