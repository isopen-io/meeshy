import XCTest
import MeeshySDK
@testable import Meeshy

/// Le rail de la carte unifiée (#21325, vues A1 et P1) : moi, puis les personnes dans l'ordre du rail, puis les
/// partages qui viennent de finir ; replié, il n'est plus qu'une poignée.
final class UnifiedMapRailModelTests: XCTestCase {

    func test_entries_meFirst_thenRailOrder_endedLast() {
        let entries = UnifiedMapRailModel.entries(rail: ["b", "a"], ended: ["z"], selected: nil)

        XCTAssertEqual(entries.map(\.id), [UnifiedMapRailModel.meId, "b", "a", "z"])
        XCTAssertEqual(entries.map(\.kind), [.me, .person, .person, .ended])
    }

    func test_entries_selected_marksOnlyThatPerson() {
        let entries = UnifiedMapRailModel.entries(rail: ["a", "b"], ended: [], selected: "b")

        XCTAssertEqual(entries.filter(\.isSelected).map(\.id), ["b"])
    }

    func test_entries_endedPersonSharingAgain_isListedOnceAsAPerson() {
        let entries = UnifiedMapRailModel.entries(rail: ["a"], ended: ["a"], selected: nil)

        XCTAssertEqual(entries.map(\.id), [UnifiedMapRailModel.meId, "a"])
        XCTAssertEqual(entries.last?.kind, .person)
    }

    func test_entries_selectedEndedPerson_isNeverMarked() {
        let entries = UnifiedMapRailModel.entries(rail: [], ended: ["z"], selected: "z")

        XCTAssertTrue(entries.filter(\.isSelected).isEmpty, "un partage fini n'a pas de fiche à choisir")
    }

    func test_handle_severalPeople_leadsWithTheFirstAndCountsTheOthers() {
        let handle = UnifiedMapRailModel.handle(rail: ["a", "b", "c", "d", "e"])

        XCTAssertEqual(handle, UnifiedMapRailHandle(leadId: "a", others: 4))
    }

    func test_handle_nobody_hasNoLead() {
        XCTAssertEqual(UnifiedMapRailModel.handle(rail: []), UnifiedMapRailHandle(leadId: nil, others: 0))
    }
}
