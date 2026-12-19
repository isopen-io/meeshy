import SwiftUI
import XCTest
import SwiftUI
@testable import MeeshyUI

/// Le glyphe batterie porte son chiffre DANS l'icône, sans « % », et le retire là où la loi des badges d'avatar dit
/// qu'il ne se lirait plus.
@MainActor
final class MeeshyBatteryLevelIconTests: XCTestCase {

    func test_showsNumber_isDecidedByTheBadgeLaw_notByTheIcon() {
        XCTAssertFalse(AvatarBadgeLayout(footprint: 44).batteryShowsLevel, "sous 22 pt de large, le remplissage seul")
        XCTAssertTrue(AvatarBadgeLayout(footprint: 52).batteryShowsLevel)
        let icon = MeeshyBatteryLevelIcon(level: 80, charging: false, tint: .green, height: 14, showsNumber: false)
        XCTAssertFalse(icon.showsNumber, "l'icône ne redécide pas : elle peint ce qu'on lui remet")
    }

    func test_init_clampsTheLevel() {
        XCTAssertEqual(MeeshyBatteryLevelIcon(level: 140, charging: false, tint: .green, height: 14, showsNumber: true).level, 100)
        XCTAssertEqual(MeeshyBatteryLevelIcon(level: -3, charging: false, tint: .green, height: 14, showsNumber: true).level, 0)
    }

    func test_fillFraction_followsTheLevel_andNeverVanishes() {
        XCTAssertEqual(MeeshyBatteryLevelIcon.fillFraction(level: 50), 0.5, accuracy: 1e-9)
        XCTAssertEqual(MeeshyBatteryLevelIcon.fillFraction(level: 100), 1, accuracy: 1e-9)
        XCTAssertGreaterThan(MeeshyBatteryLevelIcon.fillFraction(level: 0), 0)
    }
}
