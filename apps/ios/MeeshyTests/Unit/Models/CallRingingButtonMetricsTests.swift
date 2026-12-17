import XCTest
@testable import Meeshy

/// Tour de recette du 2026-12-17 : avant le décroché, Micro, Caméra et Effets faisaient 64 pt et Raccrocher 56 pt,
/// leurs libellés ne tombaient pas sur la même ligne. Une seule mesure pour toute la rangée.
@MainActor
final class CallRingingButtonMetricsTests: XCTestCase {

    func test_theRingingRow_sharesOneDiameterAndOneColumn() throws {
        XCTAssertGreaterThanOrEqual(CallRingingButtonMetrics.diameter, 44)
        XCTAssertGreaterThan(CallRingingButtonMetrics.column, CallRingingButtonMetrics.diameter)

        let controls = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Controls.swift"))
        XCTAssertTrue(controls.contains(".endCallGlass(diameter: CallRingingButtonMetrics.diameter)"))
        XCTAssertTrue(controls.contains(".callControlGlass(diameter: CallRingingButtonMetrics.diameter, isActive: hasActiveEffects"))
        XCTAssertEqual(controls.components(separatedBy: ".frame(width: CallRingingButtonMetrics.column)").count - 1, 2, "Effets et Raccrocher")

        let preview = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallPreviewViews.swift"))
        XCTAssertTrue(preview.contains(".callControlGlass(diameter: CallRingingButtonMetrics.diameter, isActive: isOn"))
        XCTAssertTrue(preview.contains(".frame(width: CallRingingButtonMetrics.column)"))
    }
}
