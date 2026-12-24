import Foundation
import XCTest
@testable import MeeshyUI

/// Une rangée du titre partage son toucher : de côté elle défile, vers le haut ou le bas elle tire le panneau (#26178).
final class MeeshyPanelHandleTests: XCTestCase {
    func test_pulls_verticalOnly() {
        XCTAssertTrue(MeeshyPanelHandleRule.pulls(CGSize(width: 3, height: -12)))
        XCTAssertTrue(MeeshyPanelHandleRule.pulls(CGSize(width: -3, height: 12)))
        XCTAssertFalse(MeeshyPanelHandleRule.pulls(CGSize(width: 12, height: 3)))
        XCTAssertFalse(MeeshyPanelHandleRule.pulls(CGSize(width: 10, height: 10)))
    }

    func test_handle_usesTheWindowSpace() throws {
        let source = try String(contentsOf: URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Kit/MeeshyPanelHandle.swift"), encoding: .utf8)
        XCTAssertTrue(source.contains("DragGesture(minimumDistance: 10, coordinateSpace: .global)"),
                      "lu dans son espace local, le doigt perd la moitié de sa course : la poignée monte avec le panneau")
    }
}
