import SwiftUI
import XCTest
import SwiftUI
@testable import MeeshyUI

/// Le glyphe batterie porte son chiffre DANS l'icône, sans « % », et le retire sous la taille où il ne se lit plus.
final class MeeshyBatteryLevelIconTests: XCTestCase {

    func test_showsNumber_belowTheMinimumHeight_isFillOnly() {
        XCTAssertFalse(MeeshyBatteryLevelIcon.showsNumber(height: MeeshyBatteryLevelIcon.minimumHeightForNumber - 0.5))
        XCTAssertTrue(MeeshyBatteryLevelIcon.showsNumber(height: MeeshyBatteryLevelIcon.minimumHeightForNumber))
    }

    func test_init_clampsTheLevel() {
        XCTAssertEqual(MeeshyBatteryLevelIcon(level: 140, charging: false, tint: .green, height: 14).level, 100)
        XCTAssertEqual(MeeshyBatteryLevelIcon(level: -3, charging: false, tint: .green, height: 14).level, 0)
    }

    func test_fillFraction_followsTheLevel_andNeverVanishes() {
        XCTAssertEqual(MeeshyBatteryLevelIcon.fillFraction(level: 50), 0.5, accuracy: 1e-9)
        XCTAssertEqual(MeeshyBatteryLevelIcon.fillFraction(level: 100), 1, accuracy: 1e-9)
        XCTAssertGreaterThan(MeeshyBatteryLevelIcon.fillFraction(level: 0), 0)
    }
}
