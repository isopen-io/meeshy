import XCTest
import SwiftUI
import UIKit
@testable import MeeshyUI

/// La marge de toucher INVISIBLE (#21692, règle 1 de la passe #21517) : un
/// contrôle secondaire peut être dessiné sous 44 pt, sa zone de toucher
/// s'étend sans déplacer un point, et jamais au-delà de la place libre.
@MainActor
final class MeeshyTouchMarginTests: XCTestCase {

    func test_margin_withoutNeighbour_reachesTheTapTarget() {
        XCTAssertEqual(MeeshyTapTarget.margin(forVisualSide: 20), 12)
        XCTAssertEqual(MeeshyTapTarget.margin(forVisualSide: 28), 8)
        XCTAssertEqual(MeeshyTapTarget.margin(forVisualSide: 44), 0)
    }

    func test_margin_withANeighbour_staysWithinTheRoom() {
        XCTAssertEqual(MeeshyTapTarget.margin(forVisualSide: 20, room: MeeshySpacing.md / 2), 6)
        XCTAssertEqual(MeeshyTapTarget.margin(forVisualSide: 40, room: 6), 2)
    }

    func test_margin_negativeRoom_isZero() {
        XCTAssertEqual(MeeshyTapTarget.margin(forVisualSide: 20, room: -4), 0)
    }

    func test_touchMargin_keepsTheLayoutBox() {
        let bounds = CGSize(width: 1000, height: 1000)
        let before = UIHostingController(rootView: Color.clear.frame(width: 20, height: 16))
        let after = UIHostingController(rootView: Color.clear
            .frame(width: 20, height: 16)
            .meeshyTouchMargin(horizontal: 6, vertical: 14))
        XCTAssertEqual(after.sizeThatFits(in: bounds), before.sizeThatFits(in: bounds))
    }
}
