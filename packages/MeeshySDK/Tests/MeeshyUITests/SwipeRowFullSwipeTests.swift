import CoreGraphics
import XCTest
@testable import MeeshyUI

/// #26085 — forcer le balayage étire l'action du bord, puis la déclenche au lâcher.
final class SwipeRowFullSwipeTests: XCTestCase {

    private func armed(_ position: CGFloat, leading: CGFloat = 76, trailing: CGFloat = 152) -> SwipeRowEdge? {
        SwipeRowRules.armedEdge(position: position, leadingZone: leading, trailingZone: trailing, rowWidth: 440)
    }

    func test_fullSwipeDistance_isHalfTheRow_neverTooCloseToTheButtons_neverBeyondTheCap() {
        XCTAssertEqual(SwipeRowRules.fullSwipeDistance(zone: 152, rowWidth: 440), 220)
        XCTAssertEqual(SwipeRowRules.fullSwipeDistance(zone: 152, rowWidth: 320), 208)
        XCTAssertEqual(SwipeRowRules.fullSwipeDistance(zone: 76, rowWidth: 1000), 280)
    }

    func test_armedEdge_atTheThreshold_armsTheSwipedSide() {
        XCTAssertEqual(armed(-220), .trailing)
        XCTAssertEqual(armed(220), .leading)
    }

    func test_armedEdge_belowTheThreshold_isDisarmed() {
        XCTAssertNil(armed(-219))
        XCTAssertNil(armed(219))
        XCTAssertNil(armed(0))
    }

    func test_armedEdge_sideWithoutAction_neverArms() {
        XCTAssertNil(armed(900, leading: 0))
        XCTAssertNil(armed(-900, trailing: 0))
    }

    func test_cellWidth_withinTheZone_everyCellKeepsItsWidth() {
        XCTAssertEqual(width(0, reveal: 120, isArmed: false), 76)
        XCTAssertEqual(width(1, reveal: 120, isArmed: false), 76)
    }

    func test_cellWidth_beyondTheZone_onlyTheEdgeActionStretches() {
        XCTAssertEqual(width(0, reveal: 192, isArmed: false), 116)
        XCTAssertEqual(width(1, reveal: 192, isArmed: false), 76)
    }

    func test_cellWidth_armed_theEdgeActionTakesEverything() {
        XCTAssertEqual(width(0, reveal: 230, isArmed: true), 230)
        XCTAssertEqual(width(1, reveal: 230, isArmed: true), 0)
    }

    private func width(_ index: Int, reveal: CGFloat, isArmed: Bool) -> CGFloat {
        SwipeRowRules.cellWidth(index: index, count: 2, reveal: reveal, base: 76, isArmed: isArmed)
    }
}
