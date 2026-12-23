import XCTest
@testable import MeeshySDK

/// #25917 (parent #25915) — la PROFONDEUR d'un fond, miroir de `packages/shared/types/appearance-design.ts`
/// (`depth`) et de ses témoins (`packages/shared/__tests__/appearance-depth.test.ts`). Le SDK la lit en
/// TOLÉRANT : un bloc illisible coûte la profondeur, jamais le fond ; une couche illisible coûte la couche seule.
final class AppearanceDepthDecodingTests: XCTestCase {

    private static let palettes = ##"{"light":{"base":"#F7F7FB","ink":"#1E1B4B","soft":"#E4E4F0"},"dark":{"base":"#0F0E1A","ink":"#C7C5F0","soft":"#1B1A2E"}}"##
    private static let backdrop = #"{"angle":160,"stops":[{"role":"base","at":0},{"role":"soft","at":1}],"blobs":[{"x":0.2,"y":0.1,"r":0.6,"role":"accent","opacity":0.1}]}"#

    private static func stroke(opacity: Double = 0.08, d: String = "M0 0L10 10") -> String {
        #"{"d":"\#(d)","role":"ink","opacity":\#(opacity),"width":1}"#
    }

    private static func layer(drift: Double, width: Double = 40, rotation: Double = 0, scale: Double = 2, paths: [String] = [AppearanceDepthDecodingTests.stroke()]) -> String {
        #"{"width":\#(width),"height":40,"scale":\#(scale),"rotation":\#(rotation),"paths":[\#(paths.joined(separator: ","))],"drift":\#(drift)}"#
    }

    private static func pattern(depth: String? = nil) -> String {
        let tail = depth.map { #","depth":\#($0)"# } ?? ""
        return #"{"key":"motif","style":"pattern","palettes":\#(palettes),"tile":{"width":24,"height":24,"scale":1,"rotation":0,"paths":[\#(stroke())]},"fit":"fill"\#(tail)}"#
    }

    private static func gradient(depth: String) -> String {
        #"{"key":"aplat","style":"gradient","palettes":\#(palettes),"gradient":\#(backdrop),"fit":"fill","depth":\#(depth)}"#
    }

    private func decode(_ json: String) throws -> AppearanceDesign {
        try JSONDecoder().decode(AppearanceDesign.self, from: Data(json.utf8))
    }

    private func depth(backdrop: String? = nil, layers: [String]) -> String {
        let ground = backdrop.map { #""backdrop":\#($0),"# } ?? ""
        return #"{\#(ground)"layers":[\#(layers.joined(separator: ","))]}"#
    }

    // MARK: Lecture

    func test_decode_withoutDepth_hasNone() throws {
        XCTAssertNil(try decode(Self.pattern()).depth)
    }

    func test_decode_withABackdropAndTwoLayers_readsThemWithTheirDrift() throws {
        let design = try decode(Self.pattern(depth: depth(backdrop: Self.backdrop, layers: [Self.layer(drift: 0.08), Self.layer(drift: 0.15)])))
        let read = try XCTUnwrap(design.depth)
        XCTAssertEqual(read.layers.map(\.drift), [0.08, 0.15])
        XCTAssertEqual(read.backdrop?.angle, 160)
        XCTAssertEqual(read.backdrop?.blobs.count, 1)
        XCTAssertEqual(read.layers.first?.tile.width, 40)
        XCTAssertEqual(read.layers.first?.tile.paths.count, 1)
    }

    func test_decode_anIllegibleDepthBlock_keepsTheRestOfTheDesign() throws {
        for broken in [#""profond""#, #"{"layers":3}"#, #"{"backdrop":{}}"#, "[]"] {
            let design = try decode(Self.pattern(depth: broken))
            XCTAssertNil(design.depth, "bloc \(broken)")
            XCTAssertEqual(design.tile?.width, 24, "le fond se lit sans sa profondeur : \(broken)")
        }
    }

    func test_decode_aThirdLayer_dropsTheDepth_likeTheContract() throws {
        let design = try decode(Self.pattern(depth: depth(layers: [Self.layer(drift: 0.05), Self.layer(drift: 0.1), Self.layer(drift: 0.15)])))
        XCTAssertNil(design.depth)
        XCTAssertNotNil(design.tile)
    }

    func test_decode_aLayerOutsideTheContract_isIgnoredAlone() throws {
        let broken = [
            Self.layer(drift: 0.6),
            Self.layer(drift: -0.1),
            Self.layer(drift: 0.1, rotation: 60),
            Self.layer(drift: 0.1, scale: 4),
            Self.layer(drift: 0.1, width: 0),
            Self.layer(drift: 0.1, paths: []),
            Self.layer(drift: 0.1, paths: [Self.stroke(opacity: 0.5)]),
            Self.layer(drift: 0.1, paths: Array(repeating: Self.stroke(), count: 25)),
            #"{"width":40}"#
        ]
        for layer in broken {
            let design = try decode(Self.pattern(depth: depth(layers: [layer, Self.layer(drift: 0.2)])))
            XCTAssertEqual(design.depth?.layers.map(\.drift), [0.2], "couche \(layer)")
        }
    }

    func test_decode_anIllegibleBackdrop_isIgnored_andTheLayersStay() throws {
        let oneStop = #"{"angle":10,"stops":[{"role":"base","at":0}],"blobs":[]}"#
        let design = try decode(Self.pattern(depth: depth(backdrop: oneStop, layers: [Self.layer(drift: 0.1)])))
        XCTAssertNil(design.depth?.backdrop)
        XCTAssertEqual(design.depth?.layers.count, 1)
    }

    func test_decode_aBackdropUnderAGradientStyle_isIgnored_itsLayersAreKept() throws {
        let design = try decode(Self.gradient(depth: depth(backdrop: Self.backdrop, layers: [Self.layer(drift: 0.1)])))
        XCTAssertNil(design.depth?.backdrop, "un dégradé ne se pose pas sous un fond qui EST un dégradé")
        XCTAssertEqual(design.depth?.layers.count, 1)
        XCTAssertNotNil(design.gradient)
    }

    func test_decode_layersBeyondTheirPathBudget_dropTheDepth() throws {
        let long = "M0 0" + String(repeating: "L1 1", count: 990)
        let within = Self.layer(drift: 0.1, paths: Array(repeating: Self.stroke(d: long), count: 6))
        XCTAssertEqual(try decode(Self.pattern(depth: depth(layers: [within]))).depth?.layers.count, 1)
        let over = Self.layer(drift: 0.1, paths: Array(repeating: Self.stroke(d: long), count: 7))
        XCTAssertGreaterThan(7 * long.count, AppearanceDepth.maxPathLength)
        XCTAssertNil(try decode(Self.pattern(depth: depth(layers: [over]))).depth)
    }

    func test_decode_aDepthWithNothingToPaint_isNone() throws {
        XCTAssertNil(try decode(Self.pattern(depth: depth(layers: []))).depth)
    }

    // MARK: Ordre et surface

    func test_layersByDistance_paintsTheSlowestFirst_whateverTheWrittenOrder() throws {
        let read = try XCTUnwrap(try decode(Self.pattern(depth: depth(layers: [Self.layer(drift: 0.15), Self.layer(drift: 0.05)]))).depth)
        XCTAssertEqual(read.layersByDistance(for: .wallpaper).map(\.drift), [0.05, 0.15])
    }

    func test_layersByDistance_aWallpaperDropsALayerInkedOver12Percent_aBannerKeepsIt() throws {
        let dense = Self.layer(drift: 0.1, paths: [Self.stroke(opacity: 0.2)])
        let read = try XCTUnwrap(try decode(Self.pattern(depth: depth(layers: [dense, Self.layer(drift: 0.2)]))).depth)
        XCTAssertEqual(read.layersByDistance(for: .wallpaper).map(\.drift), [0.2])
        XCTAssertEqual(read.layersByDistance(for: .banner).map(\.drift), [0.1, 0.2])
        XCTAssertEqual(AppearanceSurface.wallpaper.maxPatternInk, 0.12)
        XCTAssertEqual(AppearanceSurface.banner.maxPatternInk, 0.32)
    }

    // MARK: Aller-retour

    func test_depth_survivesARoundTrip_andChangesEquality() throws {
        let plain = try decode(Self.pattern())
        let deep = try decode(Self.pattern(depth: depth(backdrop: Self.backdrop, layers: [Self.layer(drift: 0.1)])))
        XCTAssertNotEqual(plain, deep)
        XCTAssertEqual(try JSONDecoder().decode(AppearanceDesign.self, from: JSONEncoder().encode(deep)), deep)
    }

    func test_bundledCatalog_stillDecodes() {
        XCTAssertFalse(AppearanceCatalog.shared.wallpaperPacks.isEmpty)
    }
}
