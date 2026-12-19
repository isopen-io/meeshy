import XCTest
import SwiftUI
import MeeshyUI
@testable import Meeshy

/// **Un réel couvre l'écran entier, et son chrome se pose dans la zone sûre** (#24944).
final class ReelsCoverGeometryTests: XCTestCase {

    private let window = EdgeInsets(top: 62, leading: 0, bottom: 34, trailing: 0)

    func test_lift_isTheBandsHeightAboveTheReader_andZeroWithoutBand() {
        XCTAssertEqual(ReelsCoverGeometry.lift(globalMinY: 110), 110, "la bannière du joueur (110 pt) : le lecteur remonte d'autant")
        XCTAssertEqual(ReelsCoverGeometry.lift(globalMinY: 0), 0)
        XCTAssertEqual(ReelsCoverGeometry.lift(globalMinY: -12), 0, "jamais vers le bas")
    }

    func test_coverFrame_reachesTheTopOfTheWindow_andKeepsItsBottom() {
        let underBand = CGRect(x: 0, y: 64, width: 402, height: 810)
        let cover = ReelsCoverGeometry.coverFrame(globalFrame: underBand)
        XCTAssertEqual(cover, CGRect(x: 0, y: 0, width: 402, height: 874),
                       "sous le mini-lecteur audio (64 pt), le lecteur couvre toujours les 874 pt de l'écran")
    }

    func test_chromeInsets_onceLifted_takeTheWindowsTopInset() {
        let underBand = EdgeInsets(top: 0, leading: 0, bottom: 34, trailing: 0)
        let insets = ReelsCoverGeometry.chromeInsets(measured: underBand, windowTop: window.top, lift: 110)
        XCTAssertEqual(insets.top, 62, "remonté sous l'îlot, la barre du haut lit la marge de la fenêtre")
        XCTAssertEqual(insets.bottom, 34)
    }

    func test_chromeInsets_withoutLift_areTheMeasuredOnes() {
        XCTAssertEqual(ReelsCoverGeometry.chromeInsets(measured: window, windowTop: 0, lift: 0), window)
    }

    func test_bottomChrome_clearsTheHomeIndicator_andKeepsAirWithoutOne() {
        XCTAssertEqual(ReelChromeInsets.bottom(safeAreaBottom: 34), 44, "iPhone à îlot : la valeur d'avant, inchangée")
        XCTAssertEqual(ReelChromeInsets.bottom(safeAreaBottom: 0), 16, "iPhone SE : 16 pt, plus 44 pt perdus sous le contenu")
        XCTAssertEqual(ReelChromeInsets.bottom(safeAreaBottom: 20), 30, "iPad")
    }

    func test_topBar_sitsUnderTheIsland_withAFloor() {
        XCTAssertEqual(ReelChromeInsets.topBar(safeAreaTop: 62), 62)
        XCTAssertEqual(ReelChromeInsets.topBar(safeAreaTop: 0), 50, "la barre d'état masquée fait fluctuer la marge : plancher")
    }

    func test_galleryDots_sitBelowTheTopBar_neverOnTheStatusBar() {
        let dots = ReelChromeInsets.galleryDotsTop(safeAreaTop: 62)
        XCTAssertGreaterThanOrEqual(dots, 62 + FullscreenChromeMetrics.topInset + FullscreenChromeMetrics.tapTarget,
                                    "les points passent sous « retour · ⋯ », plus à 8 pt du bord, sur l'heure et la batterie")
    }

    // MARK: - Garde : le défaut ne revient pas en silence

    private func source(_ relative: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: root.appendingPathComponent(relative), encoding: .utf8)
    }

    func test_guard_theRevealContainerLiftsTheReaderAboveTheBands() throws {
        let src = try source("Meeshy/Features/Main/Views/ReelsRevealContainer.swift")
        XCTAssertTrue(src.contains("ReelsCoverGeometry.coverFrame(globalFrame:"),
                      "le lecteur couvre la zone des bandeaux qui compriment la racine")
        XCTAssertTrue(src.contains(".offset(y: -lift)"), "il remonte jusqu'au haut de la fenêtre")
    }

    func test_guard_noReelPageChromeSitsAtAHardCodedDistanceFromTheBottom() throws {
        let page = try source("Meeshy/Features/Main/Views/ReelPageView.swift")
        let literalBottom = try NSRegularExpression(pattern: #"\.padding\(\.bottom,\s*[0-9]"#)
        XCTAssertEqual(literalBottom.numberOfMatches(in: page, range: NSRange(page.startIndex..., in: page)), 0,
                       "le chrome d'une page de réel se pose par ReelChromeInsets, jamais à une hauteur codée")
        let player = try source("Meeshy/Features/Main/Views/ReelsPlayerView.swift")
        XCTAssertFalse(player.contains("max(safeArea.top, 50)"), "la barre du haut passe par ReelChromeInsets.topBar")
    }
}
