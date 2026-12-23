import XCTest
import SwiftUI
import UIKit
import MeeshySDK
@testable import MeeshyUI

/// #25917 (parent #25915) — la profondeur se PEINT : ses couches sont des tuiles rendues une fois
/// (cache, plafond @2x), transparentes, posées entre le fond et la forme ; une couche droite dérive à
/// SA dérive, rapportée à celle de la tuile (0,25), et la grille bouge par une transformée.
@MainActor
final class AppearanceDepthRenderingTests: XCTestCase {

    private static let palettes = ##"{"light":{"base":"#F7F7FB","ink":"#1E1B4B","soft":"#E4E4F0"},"dark":{"base":"#0F0E1A","ink":"#C7C5F0","soft":"#1B1A2E"}}"##
    private static let backdrop = #"{"angle":160,"stops":[{"role":"base","at":0},{"role":"soft","at":1}],"blobs":[{"x":0.2,"y":0.1,"r":0.6,"role":"accent","opacity":0.1}]}"#
    private static let stroke = #"{"d":"M0 0L10 10","role":"ink","opacity":0.08,"width":1}"#

    private static func layer(drift: Double, width: Double = 40, rotation: Double = 0) -> String {
        #"{"width":\#(width),"height":40,"scale":2,"rotation":\#(rotation),"paths":[\#(stroke)],"drift":\#(drift)}"#
    }

    private static let depth = #"{"backdrop":\#(backdrop),"layers":[\#(layer(drift: 0.15, width: 30)),\#(layer(drift: 0.05, width: 50))]}"#

    private func design(_ style: String, depth: String? = AppearanceDepthRenderingTests.depth) throws -> AppearanceDesign {
        let shape: String
        switch style {
        case "illustration": shape = #""scene":{"viewBox":[0,0,100,60],"anchor":"bottom","paths":[\#(Self.stroke)]}"#
        case "gradient": shape = #""gradient":\#(Self.backdrop)"#
        default: shape = #""tile":{"width":24,"height":24,"scale":1,"rotation":0,"paths":[\#(Self.stroke)]}"#
        }
        let tail = depth.map { #","depth":\#($0)"# } ?? ""
        let json = #"{"key":"profond-\#(style)","style":"\#(style)","palettes":\#(Self.palettes),\#(shape),"fit":"fill"\#(tail)}"#
        return try JSONDecoder().decode(AppearanceDesign.self, from: Data(json.utf8))
    }

    private func hasAlpha(_ image: UIImage) throws -> Bool {
        switch try XCTUnwrap(image.cgImage).alphaInfo {
        case .none, .noneSkipFirst, .noneSkipLast: return false
        default: return true
        }
    }

    // MARK: La vitesse d'une couche

    func test_relativeRate_isTheLayersDriftOverTheTilesDrift() {
        XCTAssertEqual(AppearanceTileDrift.tileRate, 0.25)
        XCTAssertEqual(AppearanceTileDrift.relativeRate(ofDrift: 0.25), 1, accuracy: 0.0001)
        XCTAssertEqual(AppearanceTileDrift.relativeRate(ofDrift: 0.125), 0.5, accuracy: 0.0001)
        XCTAssertEqual(AppearanceTileDrift.relativeRate(ofDrift: 0.5), 2, accuracy: 0.0001)
        XCTAssertEqual(AppearanceTileDrift.relativeRate(ofDrift: 0), 0)
        XCTAssertEqual(AppearanceTileDrift.relativeRate(ofDrift: -1), 0, "une dérive négative ne s'invente pas")
    }

    /// Une couche droite dérive ; une couche tournée ou à dérive nulle reste fixe.
    func test_layerDrifts_onlyAStraightLayerWithADrift() throws {
        let layers = try XCTUnwrap(try design("pattern", depth: #"{"layers":[\#(Self.layer(drift: 0.1, rotation: 20)),\#(Self.layer(drift: 0))]}"#).depth?.layers)
        XCTAssertFalse(AppearanceTileDrift.drifts(layers[0]))
        XCTAssertFalse(AppearanceTileDrift.drifts(layers[1]))
        let straight = try XCTUnwrap(try design("pattern").depth?.layers.first)
        XCTAssertTrue(AppearanceTileDrift.drifts(straight))
    }

    // MARK: Le rendu des tuiles

    func test_layerImage_isTransparent_sizedAtItsScale_andCappedAt2x() throws {
        AppearanceTileCache.shared.removeAll()
        let deep = try design("pattern")
        let layer = try XCTUnwrap(deep.depth?.layersByDistance(for: .wallpaper).first)
        let image = try XCTUnwrap(AppearanceTileRenderer.layerImage(design: deep, layer: layer, isDark: false, accentHex: "#6366F1", displayScale: 3))
        XCTAssertEqual(image.size.width, layer.tile.width * layer.tile.scale, accuracy: 0.01)
        XCTAssertEqual(image.scale, 2)
        XCTAssertTrue(try hasAlpha(image), "une couche laisse voir le fond sous elle")
    }

    func test_layerImage_sameLayer_isCached_andTwoLayersAreTwoTiles() throws {
        AppearanceTileCache.shared.removeAll()
        let deep = try design("pattern")
        let layers = try XCTUnwrap(deep.depth?.layersByDistance(for: .wallpaper))
        let far = AppearanceTileRenderer.layerImage(design: deep, layer: layers[0], isDark: false, accentHex: "#6366F1", displayScale: 2)
        let again = AppearanceTileRenderer.layerImage(design: deep, layer: layers[0], isDark: false, accentHex: "#6366F1", displayScale: 2)
        let near = AppearanceTileRenderer.layerImage(design: deep, layer: layers[1], isDark: false, accentHex: "#6366F1", displayScale: 2)
        XCTAssertNotNil(far)
        XCTAssertTrue(far === again)
        XCTAssertFalse(far === near)
    }

    func test_tileImage_ofADesignWithDepth_isTransparent_withoutDepthItStaysOpaque() throws {
        AppearanceTileCache.shared.removeAll()
        let deep = try XCTUnwrap(AppearanceTileRenderer.tileImage(design: try design("pattern"), isDark: false, accentHex: "#6366F1", displayScale: 2))
        XCTAssertTrue(try hasAlpha(deep), "la tuile se pose SUR la profondeur : elle ne la recouvre pas de son aplat")
        let flat = try XCTUnwrap(AppearanceTileRenderer.tileImage(design: try design("pattern", depth: nil), isDark: false, accentHex: "#6366F1", displayScale: 2))
        XCTAssertFalse(try hasAlpha(flat))
    }

    // MARK: La couche qui dérive

    func test_driftingView_atARate_followsTheSourceScaled() throws {
        let deep = try design("pattern")
        let layer = try XCTUnwrap(deep.depth?.layersByDistance(for: .wallpaper).first)
        let image = try XCTUnwrap(AppearanceTileRenderer.layerImage(design: deep, layer: layer, isDark: false, accentHex: "#6366F1", displayScale: 2))
        let source = AppearanceTileDriftSource()
        let view = AppearanceDriftingTileView(frame: CGRect(x: 0, y: 0, width: 200, height: 400))
        view.show(image)
        view.rate = AppearanceTileDrift.relativeRate(ofDrift: layer.drift)
        view.follow(source)
        view.layoutIfNeeded()

        source.move(to: -100)

        XCTAssertEqual(view.translation, AppearanceTileDrift.translation(travel: -20, period: 80), accuracy: 0.0001,
                       "dérive 0,05 : un cinquième de la course de la tuile")
    }

    func test_driftingView_aNewRate_movesTheGridAtOnce() throws {
        let image = try XCTUnwrap(AppearanceTileRenderer.tileImage(design: try design("pattern", depth: nil), isDark: false, accentHex: "#6366F1", displayScale: 2))
        let source = AppearanceTileDriftSource()
        let view = AppearanceDriftingTileView(frame: CGRect(x: 0, y: 0, width: 200, height: 400))
        view.show(image)
        view.follow(source)
        source.move(to: -10)
        XCTAssertEqual(view.translation, -14, accuracy: 0.0001)
        view.rate = 0.5
        XCTAssertEqual(view.translation, -19, accuracy: 0.0001)
    }

    // MARK: La vue

    func test_view_isEquatableOnItsSurface() throws {
        let deep = try design("pattern")
        let wallpaper = AppearanceDesignView(design: deep, isDark: false, accentHex: "#6366F1")
        XCTAssertEqual(wallpaper, AppearanceDesignView(design: deep, isDark: false, accentHex: "#6366F1", surface: .wallpaper))
        XCTAssertNotEqual(wallpaper, AppearanceDesignView(design: deep, isDark: false, accentHex: "#6366F1", surface: .banner))
    }

    func test_everyStyleWithDepth_rendersWithoutCrashing_fixedOrDrifting() throws {
        let source = AppearanceTileDriftSource()
        for style in ["pattern", "illustration", "gradient"] {
            let depth = style == "gradient" ? #"{"layers":[\#(Self.layer(drift: 0.1)),\#(Self.layer(drift: 0.2, rotation: 15))]}"# : Self.depth
            let deep = try design(style, depth: depth)
            XCTAssertNotNil(deep.depth, style)
            for drift in [nil, source] {
                let host = UIHostingController(rootView: AppearanceDesignView(design: deep, isDark: true, accentHex: "#6366F1", drift: drift).frame(width: 200, height: 400))
                host.view.frame = CGRect(x: 0, y: 0, width: 200, height: 400)
                host.view.layoutIfNeeded()
                source.move(to: source.travel - 33)
                XCTAssertNotNil(host.view)
            }
        }
    }
}
