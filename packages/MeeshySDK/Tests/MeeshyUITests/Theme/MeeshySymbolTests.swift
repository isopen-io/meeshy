import XCTest
import SwiftUI
import UIKit
import MeeshySDK
@testable import MeeshyUI

@MainActor
final class MeeshySymbolTests: XCTestCase {
    func test_pin_isAMeeshySymbol_servedByTheCatalog() throws {
        let image = try XCTUnwrap(UIImage(meeshySymbol: MeeshySymbol.pin))
        XCTAssertTrue(image.isSymbolImage)
    }

    func test_pin_scalesWithTheConfiguredPointSize() throws {
        let small = try XCTUnwrap(UIImage(meeshySymbol: MeeshySymbol.pin, configuration: .init(pointSize: 12)))
        let large = try XCTUnwrap(UIImage(meeshySymbol: MeeshySymbol.pin, configuration: .init(pointSize: 48)))
        XCTAssertGreaterThan(large.size.height, small.size.height * 3)
    }

    func test_pin_isATallerThanWideDrop() throws {
        let image = try XCTUnwrap(UIImage(meeshySymbol: MeeshySymbol.pin, configuration: .init(pointSize: 40)))
        XCTAssertGreaterThan(image.size.height, image.size.width)
    }

    func test_swiftUIImage_drawsThePinThroughTheKit() throws {
        let row = MeeshyToggleRow("Plage de Ngor", systemImage: MeeshySymbol.pin, accessory: .chevron, action: {})
            .frame(width: 320)
        let renderer = ImageRenderer(content: row)
        renderer.scale = 2
        let image = try XCTUnwrap(renderer.uiImage)
        XCTAssertGreaterThan(image.size.height, 0)
    }

    func test_systemName_fallsBackToSFSymbols() throws {
        let image = try XCTUnwrap(UIImage(meeshySymbol: "location.fill"))
        XCTAssertTrue(image.isSymbolImage)
    }

    func test_isCustom_onlyClaimsTheMeeshyNamespace() {
        XCTAssertTrue(MeeshySymbol.isCustom(MeeshySymbol.pin))
        XCTAssertFalse(MeeshySymbol.isCustom("mappin.and.ellipse"))
    }
}
