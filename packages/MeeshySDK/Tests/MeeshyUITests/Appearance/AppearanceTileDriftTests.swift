import XCTest
import SwiftUI
import UIKit
import MeeshySDK
@testable import MeeshyUI

/// #24363 — une tuile DROITE dérive d'une course qu'on lui donne, en boucle sur sa période,
/// par une transformée : la tuile n'est rendue qu'une fois, et un motif tourné ne dérive jamais.
@MainActor
final class AppearanceTileDriftTests: XCTestCase {

    private func design(_ pack: String, _ key: String) throws -> AppearanceDesign {
        try XCTUnwrap(AppearanceCatalog.shared.wallpaper(pack: pack, design: key))
    }

    private func rotatedDesign() throws -> AppearanceDesign {
        let straight = try design("essentiels", "signature-prisme")
        let tile = try JSONDecoder().decode(
            AppearanceDesignTile.self,
            from: Data(#"{"width":40,"height":40,"scale":1,"rotation":30,"paths":[]}"#.utf8)
        )
        return AppearanceDesign(key: "tournee", style: .pattern, light: straight.light, dark: straight.dark, tile: tile)
    }

    // MARK: La période

    func test_period_ofAStraightTile_isItsHeightAtTheModelsScale() throws {
        XCTAssertEqual(AppearanceTileDrift.period(of: try design("essentiels", "signature-prisme")), 520)
        XCTAssertEqual(AppearanceTileDrift.period(of: try design("essentiels", "signature-diffusion")), 460)
        XCTAssertEqual(AppearanceTileDrift.period(of: try design("essentiels", "signature-routes")), 932)
    }

    func test_period_ofARotatedTileASceneOrAGradient_isNil() throws {
        XCTAssertNil(AppearanceTileDrift.period(of: try rotatedDesign()))
        XCTAssertNil(AppearanceTileDrift.period(of: try design("illustrations", "horizon")))
        XCTAssertNil(AppearanceTileDrift.period(of: try design("essentiels", "aurore")))
    }

    // MARK: La translation

    func test_translation_atRest_isZero() {
        XCTAssertEqual(AppearanceTileDrift.translation(travel: 0, period: 460), 0)
    }

    func test_translation_isMinusTheTravelModuloThePeriod() {
        XCTAssertEqual(AppearanceTileDrift.translation(travel: 100, period: 460), -100, accuracy: 0.0001)
        XCTAssertEqual(AppearanceTileDrift.translation(travel: 560, period: 460), -100, accuracy: 0.0001)
        XCTAssertEqual(AppearanceTileDrift.translation(travel: -100, period: 460), -360, accuracy: 0.0001)
    }

    func test_translation_loopsEveryPeriod_soTheSeamIsInvisible() {
        for travel in stride(from: -2_000.0, through: 2_000.0, by: 37.5) {
            let here = AppearanceTileDrift.translation(travel: CGFloat(travel), period: 460)
            let nextLoop = AppearanceTileDrift.translation(travel: CGFloat(travel) + 460, period: 460)
            XCTAssertEqual(here, nextLoop, accuracy: 0.0001, "course \(travel)")
            XCTAssertLessThanOrEqual(here, 0)
            XCTAssertGreaterThan(here, -460)
        }
    }

    func test_translation_withoutAUsablePeriodOrTravel_isZero() {
        XCTAssertEqual(AppearanceTileDrift.translation(travel: 120, period: 0), 0)
        XCTAssertEqual(AppearanceTileDrift.translation(travel: 120, period: -5), 0)
        XCTAssertEqual(AppearanceTileDrift.translation(travel: .infinity, period: 460), 0)
        XCTAssertEqual(AppearanceTileDrift.translation(travel: .nan, period: 460), 0)
    }

    // MARK: La grille

    func test_replication_coversTheFrame_withOneMoreRowForTheDrift() {
        let grid = AppearanceTileDrift.replication(tile: CGSize(width: 460, height: 460), covering: CGSize(width: 430, height: 932))
        XCTAssertEqual(grid.across, 1)
        XCTAssertEqual(grid.down, 4)
        let small = AppearanceTileDrift.replication(tile: CGSize(width: 22, height: 22), covering: CGSize(width: 430, height: 932))
        XCTAssertEqual(small.across, 20)
        XCTAssertEqual(small.down, 44)
    }

    func test_replication_ofAnEmptyTile_isEmpty() {
        let grid = AppearanceTileDrift.replication(tile: .zero, covering: CGSize(width: 430, height: 932))
        XCTAssertEqual(grid.across, 0)
        XCTAssertEqual(grid.down, 0)
    }

    // MARK: La source

    func test_source_givesItsTravelAtOnce_thenEveryMove_untilDetached() {
        let source = AppearanceTileDriftSource()
        let owner = NSObject()
        var received: [CGFloat] = []
        source.move(to: 12)
        source.attach(owner) { received.append($0) }
        source.move(to: 30)
        source.move(to: 30)
        source.detach(owner)
        source.move(to: 45)
        XCTAssertEqual(received, [12, 30], "la course courante d'abord, un même point ne repart pas, rien après le départ")
        XCTAssertEqual(source.listenerCount, 0)
    }

    // MARK: La couche

    private func tileImage(_ design: AppearanceDesign) throws -> UIImage {
        try XCTUnwrap(AppearanceTileRenderer.tileImage(design: design, isDark: false, accentHex: "#6366F1", displayScale: 2))
    }

    func test_driftingView_followsTheSource_byATranslationOfItsGrid() throws {
        let image = try tileImage(try design("essentiels", "signature-prisme"))
        let source = AppearanceTileDriftSource()
        let view = AppearanceDriftingTileView(frame: CGRect(x: 0, y: 0, width: 430, height: 932))
        view.show(image)
        view.follow(source)
        view.layoutIfNeeded()

        source.move(to: -100)

        XCTAssertEqual(view.translation, -420, accuracy: 0.0001)
        XCTAssertEqual(view.columnCount, 1)
        XCTAssertEqual(view.rowCount, 3)
    }

    func test_driftingView_releasedSource_stopsMovingIt() throws {
        let image = try tileImage(try design("essentiels", "signature-diffusion"))
        let source = AppearanceTileDriftSource()
        let view = AppearanceDriftingTileView(frame: CGRect(x: 0, y: 0, width: 200, height: 400))
        view.show(image)
        view.follow(source)
        source.move(to: 50)
        view.follow(nil)
        source.move(to: 80)

        XCTAssertEqual(view.translation, -50, accuracy: 0.0001)
        XCTAssertEqual(source.listenerCount, 0)
    }

    // MARK: La vue

    func test_view_isEquatableOnTheIdentityOfItsDriftSource() throws {
        let prisme = try design("essentiels", "signature-prisme")
        let source = AppearanceTileDriftSource()
        let drifting = AppearanceDesignView(design: prisme, isDark: false, accentHex: "#6366F1", drift: source)
        XCTAssertEqual(drifting, AppearanceDesignView(design: prisme, isDark: false, accentHex: "#6366F1", drift: source))
        XCTAssertNotEqual(drifting, AppearanceDesignView(design: prisme, isDark: false, accentHex: "#6366F1", drift: AppearanceTileDriftSource()))
        XCTAssertNotEqual(drifting, AppearanceDesignView(design: prisme, isDark: false, accentHex: "#6366F1"))
    }

    func test_everyBundledDesign_withADriftSource_rendersWithoutCrashing() throws {
        let source = AppearanceTileDriftSource()
        for pack in AppearanceCatalog.shared.wallpaperPacks {
            for design in pack.designs {
                let host = UIHostingController(rootView: AppearanceDesignView(design: design, isDark: false, accentHex: "#6366F1", drift: source).frame(width: 200, height: 400))
                host.view.frame = CGRect(x: 0, y: 0, width: 200, height: 400)
                host.view.layoutIfNeeded()
                source.move(to: source.travel - 33)
                XCTAssertNotNil(host.view)
            }
        }
    }
}
