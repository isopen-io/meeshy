import XCTest
import SwiftUI
import MeeshySDK
@testable import MeeshyUI

/// La bannière d'une entité, en points (#22624) : `EntityBannerLayout` rend la hauteur que la loi générée donne à
/// chaque surface pour la largeur qu'on lui remet, et la morsure de l'avatar qui la chevauche. Les nombres sont ceux
/// de la planche `docs/product/avatar-ornements-tailles.md` § Bannières ; la loi elle-même est rejouée cas par cas
/// par `EntityBannerVectorTests`.
@MainActor
final class EntityBannerLayoutTests: XCTestCase {

    private static let widths: [CGFloat] = [160, 390, 640]

    private static let heights: [(surface: EntityBannerSurface, expected: [CGFloat])] = [
        (.ribbon, [44, 44, 44]),
        (.strip, [160.0 / 3, 64, 64]),
        (.link, [64, 96, 96]),
        (.card, [96, 130, 176]),
        (.hero, [318, 318, 318]),
    ]

    private func measured(_ view: some View, width: CGFloat) -> CGSize {
        let host = UIHostingController(rootView: view)
        host.view.setNeedsLayout()
        host.view.layoutIfNeeded()
        return host.sizeThatFits(in: CGSize(width: width, height: CGFloat.greatestFiniteMagnitude))
    }

    // MARK: - La hauteur

    func test_height_isTheThirdOfTheWidth_betweenTheBoundsOfTheSurface() {
        XCTAssertEqual(Self.heights.map { $0.surface }, EntityBannerSurface.allCases, "chaque surface de la loi a sa ligne")
        for row in Self.heights {
            for (width, expected) in zip(Self.widths, row.expected) {
                XCTAssertEqual(EntityBannerLayout.height(row.surface, width: width), expected, accuracy: 0.001,
                               "\(row.surface.rawValue) à \(width)")
            }
        }
    }

    func test_height_ofAnUnknownWidth_isTheFloorOfTheSurface() {
        for surface in EntityBannerSurface.allCases {
            let floor = EntityBannerLayout.minHeight(surface)
            XCTAssertEqual(EntityBannerLayout.height(surface, width: 0), floor, surface.rawValue)
            XCTAssertEqual(EntityBannerLayout.height(surface, width: -40), floor, surface.rawValue)
            XCTAssertEqual(EntityBannerLayout.height(surface, width: .infinity), floor, surface.rawValue)
            XCTAssertEqual(EntityBannerLayout.height(surface, width: .nan), floor, surface.rawValue)
        }
    }

    func test_bounds_areTheOnesOfTheLaw() {
        XCTAssertEqual(EntityBannerLayout.minHeight(.ribbon), 44)
        XCTAssertEqual(EntityBannerLayout.maxHeight(.ribbon), 44)
        XCTAssertEqual(EntityBannerLayout.minHeight(.strip), 44)
        XCTAssertEqual(EntityBannerLayout.maxHeight(.strip), 64)
        XCTAssertEqual(EntityBannerLayout.minHeight(.link), 64)
        XCTAssertEqual(EntityBannerLayout.maxHeight(.link), 96)
        XCTAssertEqual(EntityBannerLayout.minHeight(.card), 96)
        XCTAssertEqual(EntityBannerLayout.maxHeight(.card), 176)
        XCTAssertEqual(EntityBannerLayout.minHeight(.hero), 318)
        XCTAssertEqual(EntityBannerLayout.maxHeight(.hero), 318)
    }

    func test_aspect_isTheRatioAtWhichABannerIsCropped() {
        XCTAssertEqual(EntityBannerLayout.aspect, 3)
        XCTAssertEqual(EntityImageFormat.banner.aspect, EntityBannerLayout.aspect, "une bannière s'affiche au rapport où elle est recadrée")
    }

    // MARK: - La morsure de l'avatar

    func test_avatarOverlap_isHalfTheFootprint() {
        let bites: [(footprint: CGFloat, bite: CGFloat)] = [(44, 22), (52, 26), (56, 28), (72, 36), (80, 40), (90, 45), (96, 48)]
        for row in bites {
            XCTAssertEqual(EntityBannerLayout.avatarOverlap(footprint: row.footprint), row.bite, accuracy: 0.001,
                           "empreinte \(row.footprint)")
        }
    }

    func test_avatarOverlap_ofAnUnknownFootprint_isNothing() {
        XCTAssertEqual(EntityBannerLayout.avatarOverlap(footprint: 0), 0)
        XCTAssertEqual(EntityBannerLayout.avatarOverlap(footprint: -12), 0)
        XCTAssertEqual(EntityBannerLayout.avatarOverlap(footprint: .nan), 0)
    }

    // MARK: - Les jalons du kit

    func test_theKitMilestones_arePointsOfTheLaw() {
        XCTAssertEqual(CGFloat(MeeshyLivingBannerHeight.bar), EntityBannerLayout.minHeight(.card))
        XCTAssertEqual(CGFloat(MeeshyLivingBannerHeight.card), EntityBannerLayout.height(.card, width: 390))
        XCTAssertEqual(CGFloat(MeeshyLivingBannerHeight.hero), EntityBannerLayout.height(.hero, width: 390))
        XCTAssertEqual(CGFloat(MeeshyCollapsingHeroRecipe.expandedHeight), EntityBannerLayout.height(.hero, width: 390))
        XCTAssertEqual(CGFloat(MeeshyCollapsingHeroRecipe.collapsedHeight), EntityBannerLayout.minHeight(.card))
    }

    // MARK: - La boîte

    func test_entityBanner_takesTheProposedWidth_andTheHeightOfTheLaw() {
        let card = measured(Color.red.entityBanner(.card), width: 390)
        XCTAssertEqual(card.width, 390, accuracy: 1)
        XCTAssertEqual(card.height, 130, accuracy: 1)
        XCTAssertEqual(measured(Color.red.entityBanner(.card), width: 160).height, 96, accuracy: 1)
        XCTAssertEqual(measured(Color.red.entityBanner(.card), width: 640).height, 176, accuracy: 1)
        XCTAssertEqual(measured(Color.red.entityBanner(.link), width: 390).height, 96, accuracy: 1)
        XCTAssertEqual(measured(Color.red.entityBanner(.strip), width: 164).height, 164.0 / 3, accuracy: 1)
        XCTAssertEqual(measured(Color.red.entityBanner(.ribbon), width: 390).height, 44, accuracy: 1)
        XCTAssertEqual(measured(Color.red.entityBanner(.hero), width: 390).height, 318, accuracy: 1)
    }

    func test_entityBanner_keepsTheHeightOfTheLaw_whateverItsContentAsks() {
        let tall = Color.red.frame(height: 400).entityBanner(.card)
        XCTAssertEqual(measured(tall, width: 390).height, 130, accuracy: 1)
        let short = Color.red.frame(height: 20).entityBanner(.card)
        XCTAssertEqual(measured(short, width: 390).height, 130, accuracy: 1)
    }

    func test_cachedBannerImage_ofAnEntity_takesTheHeightOfItsSurface() {
        let banner = CachedBannerImage(urlString: nil, fallbackColor: "6366F1", surface: .card)
        XCTAssertEqual(measured(banner, width: 390).height, 130, accuracy: 1)
        XCTAssertEqual(measured(banner, width: 640).height, 176, accuracy: 1)
        XCTAssertEqual(banner.height, EntityBannerLayout.maxHeight(.card), "le budget de décodage vise la hauteur la plus grande")
    }

    func test_cachedBannerImage_withAGivenHeight_keepsIt() {
        let banner = CachedBannerImage(urlString: nil, fallbackColor: "6366F1", height: 180)
        XCTAssertEqual(measured(banner, width: 390).height, 180, accuracy: 1)
    }
}
