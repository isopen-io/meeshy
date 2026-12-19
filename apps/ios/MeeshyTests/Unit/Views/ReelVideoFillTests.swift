import XCTest
@testable import Meeshy

/// **Une vidéo 9:16 remplit l'écran bord à bord ; tout autre format garde
/// l'ajustement sur son fond** (décision porteur 2026-12-19, #24944).
final class ReelVideoFillTests: XCTestCase {

    func test_portrait916_fillsThePage() {
        XCTAssertEqual(ReelVideoFill.mode(width: 1080, height: 1920), .fill, "9:16 (0,5625) : bord à bord, quitte à rogner un peu")
    }

    func test_screenShaped9195_fillsThePage() {
        XCTAssertEqual(ReelVideoFill.mode(width: 1170, height: 2532), .fill, "9:19,5 (0,4621), une capture d'écran d'iPhone : bord à bord")
    }

    func test_bothBoundsOfTheTolerance_fill() {
        XCTAssertEqual(ReelVideoFill.mode(width: 45, height: 100), .fill, "0,45 : borne basse comprise")
        XCTAssertEqual(ReelVideoFill.mode(width: 60, height: 100), .fill, "0,60 : borne haute comprise (3:5)")
    }

    func test_justOutsideTheTolerance_fits() {
        XCTAssertEqual(ReelVideoFill.mode(width: 44, height: 100), .fit, "plus étroit que 0,45 : ajusté")
        XCTAssertEqual(ReelVideoFill.mode(width: 61, height: 100), .fit, "plus large que 0,60 : ajusté")
    }

    func test_otherFormats_keepFitOverTheirBackdrop() {
        XCTAssertEqual(ReelVideoFill.mode(width: 1080, height: 1350), .fit, "4:5")
        XCTAssertEqual(ReelVideoFill.mode(width: 1080, height: 1440), .fit, "3:4")
        XCTAssertEqual(ReelVideoFill.mode(width: 1080, height: 1080), .fit, "carré")
        XCTAssertEqual(ReelVideoFill.mode(width: 1920, height: 1080), .fit, "16:9 paysage")
    }

    func test_unknownOrInvalidDimensions_fit_neverACropOnAGuess() {
        XCTAssertEqual(ReelVideoFill.mode(width: nil, height: 1920), .fit, "sans largeur, on ne rogne pas à l'aveugle")
        XCTAssertEqual(ReelVideoFill.mode(width: 1080, height: nil), .fit)
        XCTAssertEqual(ReelVideoFill.mode(width: 0, height: 1920), .fit)
        XCTAssertEqual(ReelVideoFill.mode(width: 1080, height: -1), .fit)
    }
}
