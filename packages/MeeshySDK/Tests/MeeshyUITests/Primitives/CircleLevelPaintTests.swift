import XCTest
import SwiftUI
import UIKit
@testable import MeeshyUI
@testable import MeeshySDK

/// #20532 — la goutte du Sang est rouge sang, la flamme du Proche va du jaune au rouge ; l'indigo n'y revient pas.
@MainActor
final class CircleLevelPaintTests: XCTestCase {

    private let painted: [RelationLevel] = [.blood, .close]

    private func paint(_ level: RelationLevel) throws -> CircleLevelPaint {
        try XCTUnwrap(CircleLevelPaint.of(level), "\(level) n'a pas de couleur à lui")
    }

    private func contrast(_ first: Color, _ second: Color) -> Double {
        MeeshyKitRGB.contrast(MeeshyKitRGB(color: first), MeeshyKitRGB(color: second))
    }

    // MARK: - La source

    func test_blood_isOneColour_bloodRed() throws {
        XCTAssertEqual(try paint(.blood).colors, [MeeshyColors.errorStrong])
        XCTAssertEqual(try paint(.blood).tint, MeeshyColors.errorStrong)
    }

    func test_close_goesFromYellowThroughOrangeToRed_andAloneFlickers() throws {
        XCTAssertEqual(try paint(.close).colors, [MeeshyColors.warning, MeeshyColors.orange500, MeeshyColors.errorStrong])
        XCTAssertTrue(try paint(.close).flickers)
        XCTAssertFalse(try paint(.blood).flickers)
    }

    func test_neitherTheIndigoNorTheWhite_comeBackOnBloodAndClose() throws {
        let brand = [MeeshyColors.indigo300, MeeshyColors.indigo400, MeeshyColors.indigo500, MeeshyColors.indigo600,
                     MeeshyColors.brandPrimary, Color.white]
        for level in painted {
            let used = try paint(level).colors + [paint(level).plate, paint(level).tint]
            XCTAssertTrue(used.allSatisfy { !brand.contains($0) }, "\(level) reprend une couleur de marque")
        }
    }

    func test_everyColourOfTheGlyph_standsOutFromItsDisc() throws {
        for level in painted {
            for color in try paint(level).colors {
                XCTAssertGreaterThanOrEqual(contrast(color, try paint(level).plate), 3, "\(level)")
            }
        }
    }

    func test_otherLevels_haveNoColourOfTheirOwn() {
        for level in RelationLevel.allCases where !painted.contains(level) {
            XCTAssertNil(CircleLevelPaint.of(level), "\(level)")
        }
        XCTAssertNil(CircleLevelPaint.of(nil))
    }

    func test_audience_wearsTheColourOfTheCircleItAims() {
        XCTAssertEqual(PostVisibility.blood.paintedCircle, .blood)
        XCTAssertEqual(PostVisibility.close.paintedCircle, .close)
        for audience in PostVisibility.allCases where ![.blood, .close].contains(audience) {
            XCTAssertNil(audience.paintedCircle, audience.rawValue)
        }
    }

    // MARK: - L'encre posée sur la teinte d'un niveau

    func test_inkOnAFullLevel_holdsFourAndAHalfToOne() throws {
        for level in painted {
            let tint = try paint(level).tint
            XCTAssertGreaterThanOrEqual(contrast(MeeshyCircleScaleInk.onFull(tint), tint), 4.5, "\(level)")
        }
        XCTAssertEqual(MeeshyCircleScaleInk.onFull(MeeshyColors.success), MeeshyColors.indigo950, "une teinte claire garde l'encre de K33")
    }

    // MARK: - À l'écran

    func test_onScreen_theDropIsBloodRed() throws {
        let rows = try glyphRows(.blood)
        let middle = rows[rows.count / 2]
        XCTAssertLessThan(MeeshyKitRGB.contrast(middle, MeeshyKitRGB(color: MeeshyColors.errorStrong)), 1.1)
    }

    func test_onScreen_theFlameIsYellowAtTheTop_andRedAtTheBottom() throws {
        let rows = try glyphRows(.close)
        XCTAssertGreaterThan(rows[2].green, rows[rows.count - 3].green + 0.2)
    }

    func test_onScreen_theAvatarBadge_hasNoIndigoDiscForBloodAndClose() throws {
        for level in painted {
            let layout = AvatarBadgeLayout(footprint: 112)
            let image = try image(AvatarCircleBadgeView(level: level, layout: layout, ringColor: .white))
            let edge = try pixel(image, x: Int(Double(image.width) * 0.22), y: Int(Double(image.height) * 0.22))
            XCTAssertLessThan(edge.blue, 0.5, "\(level) : le disque est neutre et sombre, pas indigo")
        }
    }

    // MARK: - Le vacillement

    func test_flicker_neverRunsInReducedMotion_norInLowPower_norForAnotherLevel() {
        XCTAssertTrue(CircleFlameFlickerLaw.runs(isOn: true, reduceMotion: false, lowPower: false))
        XCTAssertFalse(CircleFlameFlickerLaw.runs(isOn: true, reduceMotion: true, lowPower: false))
        XCTAssertFalse(CircleFlameFlickerLaw.runs(isOn: true, reduceMotion: false, lowPower: true))
        XCTAssertFalse(CircleFlameFlickerLaw.runs(isOn: false, reduceMotion: false, lowPower: false))
    }

    func test_flicker_endsUpright_andRestsLongerThanItMoves() {
        let moving = CircleFlameFlickerLaw.beats.map(\.seconds).reduce(0, +)
        XCTAssertEqual(CircleFlameFlickerLaw.beats.last?.lean, 0)
        XCTAssertEqual(moving, 0.9, accuracy: 0.001)
        XCTAssertGreaterThan(CircleFlameFlickerLaw.restSeconds, moving * 2)
    }

    // MARK: - Une seule source

    /// Aucune vue du SDK ni de l'app ne repeint la goutte ou la flamme d'un cercle à la main.
    func test_theAppAndTheKit_readTheSource_notAHandPickedColour() throws {
        let root = KitAtomVectors.repositoryRoot
        let sites = [
            "packages/MeeshySDK/Sources/MeeshyUI/Primitives/AvatarCircleBadge.swift": "CircleLevelGlyph(level: level",
            "apps/ios/Meeshy/Features/Contacts/CirclesTab.swift": "CircleLevelPaint.of(level)",
            "apps/ios/Meeshy/Features/Contacts/BloodRitualView.swift": "CircleLevelGlyph(level: .blood)",
            "apps/ios/Meeshy/Features/SharedLocation/Map/BloodLocationScreen.swift": "CircleLevelGlyph(level: .blood)",
            "apps/ios/Meeshy/Features/Composer/MeeshyComposerHost+Socle.swift": "CircleLevelGlyph(audience: composerVisibility",
            "apps/ios/Meeshy/Features/Composer/ComposerAudienceSheet.swift": "CircleLevelGlyph(audience: candidate",
            "apps/ios/Meeshy/Features/Stories/Views/StoryAudienceBadge.swift": "CircleLevelGlyph(audience: plan.audience",
            "apps/ios/Meeshy/Features/Main/Components/EditPostSheet.swift": "CircleLevelGlyph(audience: selectedVisibility",
        ]
        for (path, reading) in sites {
            let code = try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8)
            XCTAssertTrue(code.contains(reading), "\(path) ne lit pas la source")
        }
    }

    // MARK: - Le banc

    private func image(_ view: some View) throws -> CGImage {
        let renderer = ImageRenderer(content: view)
        renderer.scale = 2
        return try XCTUnwrap(renderer.cgImage)
    }

    private func pixel(_ image: CGImage, x: Int, y: Int) throws -> MeeshyKitRGB {
        var data = [UInt8](repeating: 0, count: 4)
        let context = try XCTUnwrap(CGContext(data: &data, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                                              space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(image, in: CGRect(x: -x, y: y - image.height + 1, width: image.width, height: image.height))
        return MeeshyKitRGB(red: Double(data[0]) / 255, green: Double(data[1]) / 255, blue: Double(data[2]) / 255)
    }

    /// Une couleur par rangée du glyphe, lue au milieu, de haut en bas ; les rangées vides (fond bleu) sont ôtées.
    private func glyphRows(_ level: RelationLevel) throws -> [MeeshyKitRGB] {
        let image = try image(CircleLevelGlyph(level: level, side: 60)
            .frame(width: 60, height: 60)
            .background(Color(red: 0, green: 0, blue: 1))
            .environment(\.meeshyForceReduceMotion, true))
        let rows = try (0..<image.height).map { try pixel(image, x: image.width / 2, y: $0) }.filter { $0.blue < 0.4 }
        XCTAssertGreaterThan(rows.count, 30, "le glyphe est peint")
        return rows
    }
}
