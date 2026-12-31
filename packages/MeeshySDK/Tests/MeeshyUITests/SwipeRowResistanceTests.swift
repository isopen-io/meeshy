import CoreGraphics
import XCTest
@testable import MeeshyUI

/// #26778 — passé les boutons, la ligne freine de plus en plus au lieu de s'étirer sous le doigt.
final class SwipeRowResistanceTests: XCTestCase {

    private func offset(_ position: CGFloat, leading: CGFloat = 76, trailing: CGFloat = 152) -> CGFloat {
        SwipeRowRules.resistedOffset(position: position, leadingZone: leading, trailingZone: trailing)
    }

    func test_resistedOffset_withinTheButtons_followsTheFinger() {
        XCTAssertEqual(offset(0), 0)
        XCTAssertEqual(offset(40), 40)
        XCTAssertEqual(offset(76), 76)
        XCTAssertEqual(offset(-152), -152)
    }

    func test_resistedOffset_justBeyondTheButtons_doesNotJump() {
        XCTAssertEqual(offset(76.1), 76, accuracy: 0.1)
        XCTAssertEqual(offset(-152.1), -152, accuracy: 0.1)
    }

    func test_resistedOffset_beyondTheButtons_yieldsLessAndLess() {
        let steps = stride(from: CGFloat(76), through: 376, by: 50).map { offset($0) }
        let gains = zip(steps.dropFirst(), steps).map { $0 - $1 }
        XCTAssertTrue(gains.allSatisfy { $0 > 0 })
        XCTAssertTrue(zip(gains.dropFirst(), gains).allSatisfy { $0 < $1 })
    }

    func test_resistedOffset_neverExceedsTheStretchLimit() {
        XCTAssertLessThan(offset(5_000), 76 + SwipeRowRules.stretchLimit)
        XCTAssertGreaterThan(offset(-5_000), -(152 + SwipeRowRules.stretchLimit))
    }

    func test_resistedOffset_whenTheFullSwipeArms_theRowHasBarelyMovedPastItsButtons() {
        let finger = SwipeRowRules.fullSwipeDistance(zone: 76, rowWidth: 390)
        XCTAssertLessThan(offset(finger) - 76, 25)
    }

    func test_resistedOffset_sideWithoutAction_resistsFromTheFirstPoint() {
        XCTAssertLessThan(offset(60, leading: 0), 15)
        XCTAssertGreaterThan(offset(-60, trailing: 0), -15)
    }

    func test_resistedOffset_isSymmetrical() {
        XCTAssertEqual(offset(300, leading: 76, trailing: 76), -offset(-300, leading: 76, trailing: 76))
    }
}
