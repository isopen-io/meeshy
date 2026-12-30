import XCTest
import SwiftUI
@testable import MeeshyUI
@testable import MeeshySDK

/// **Ce que porte un avatar, en points (#22622).** `AvatarBadgeLayout` projette la loi générée `AvatarAdornments` sur
/// l'EMPREINTE de l'avatar : c'est le seul endroit où un badge apprend sa taille et sa place. Ces témoins épinglent
/// les valeurs de contrôle de la planche (`docs/product/avatar-ornements-tailles.md`), les ancres, les seuils et le
/// miroir des coins — les mêmes que le web et Android lisent dans leur miroir de la loi.
@MainActor
final class AvatarBadgeLayoutTests: XCTestCase {

    private static let accuracy: CGFloat = 0.01

    private static let controls: [AvatarBadgeControl] = [
        AvatarBadgeControl(footprint: 44, rim: 2, presence: 11.44, mood: 18.48, circle: 15.84,
                           batteryWidth: 20.24, batteryHeight: 9.64, showsLevel: false, cornerGlyph: 13.2, orbitFont: 8),
        AvatarBadgeControl(footprint: 52, rim: 2.5, presence: 13.52, mood: 21.84, circle: 18.72,
                           batteryWidth: 23.92, batteryHeight: 11.39, showsLevel: true, cornerGlyph: 15.6, orbitFont: 9),
        AvatarBadgeControl(footprint: 88, rim: 3, presence: 18.3, mood: 29.57, circle: 25.34,
                           batteryWidth: 32.38, batteryHeight: 15.42, showsLevel: true, cornerGlyph: 21.12, orbitFont: 12),
    ]

    // MARK: - Les valeurs de contrôle

    func test_layout_atTheRowTheConversationAndTheStoryTile_givesTheControlValuesOfTheBoard() {
        for control in Self.controls {
            let layout = AvatarBadgeLayout(footprint: control.footprint)
            let site = "empreinte \(control.footprint)"

            XCTAssertEqual(layout.rim, control.rim, accuracy: Self.accuracy, site)
            XCTAssertEqual(layout.presenceDiameter(), control.presence, accuracy: Self.accuracy, site)
            XCTAssertEqual(layout.moodSide, control.mood, accuracy: Self.accuracy, site)
            XCTAssertEqual(layout.circleDiameter, control.circle, accuracy: Self.accuracy, site)
            XCTAssertEqual(layout.batteryIconWidth, control.batteryWidth, accuracy: Self.accuracy, site)
            XCTAssertEqual(layout.batteryIconHeight, control.batteryHeight, accuracy: Self.accuracy, site)
            XCTAssertEqual(layout.batteryShowsLevel, control.showsLevel, site)
            XCTAssertEqual(layout.cornerGlyph, control.cornerGlyph, accuracy: Self.accuracy, site)
            XCTAssertEqual(layout.orbitFontSize, control.orbitFont, accuracy: Self.accuracy, site)
        }
    }

    func test_layout_atAnyFootprint_isTheGeneratedLawInPoints() {
        for footprint: CGFloat in [16, 20, 28, 36, 40, 44, 52, 56, 80, 88, 112] {
            let layout = AvatarBadgeLayout(footprint: footprint)
            let law = AvatarAdornments.resolve(nominal: Double(footprint))
            let here = AvatarAdornments.resolve(nominal: Double(footprint), here: true)

            XCTAssertEqual(layout.footprint, footprint)
            XCTAssertEqual(layout.rim, CGFloat(law.rim), accuracy: Self.accuracy)
            XCTAssertEqual(layout.presenceDiameter(), CGFloat(law.presence.diameter), accuracy: Self.accuracy)
            XCTAssertEqual(layout.presenceDiameter(here: true), CGFloat(here.presence.diameter), accuracy: Self.accuracy)
            XCTAssertEqual(layout.presenceCenter.x, CGFloat(law.presence.center.x), accuracy: Self.accuracy)
            XCTAssertEqual(layout.presenceCenter.y, CGFloat(law.presence.center.y), accuracy: Self.accuracy)
            XCTAssertEqual(layout.moodSide, CGFloat(law.mood.side), accuracy: Self.accuracy)
            XCTAssertEqual(layout.moodGlyph, CGFloat(law.mood.glyph), accuracy: Self.accuracy)
            XCTAssertEqual(layout.drawsCircle, law.circle.drawn)
            XCTAssertEqual(layout.circleDiameter, CGFloat(law.circle.diameter), accuracy: Self.accuracy)
            XCTAssertEqual(layout.circleGlyph, CGFloat(law.circle.glyph), accuracy: Self.accuracy)
            XCTAssertEqual(layout.circleCenter.x, CGFloat(law.circle.center.x), accuracy: Self.accuracy)
            XCTAssertEqual(layout.circleCenter.y, CGFloat(law.circle.center.y), accuracy: Self.accuracy)
            XCTAssertEqual(layout.drawsPeek, law.peek.drawn)
            XCTAssertEqual(layout.peekDiameter, CGFloat(law.peek.diameter), accuracy: Self.accuracy)
            XCTAssertEqual(layout.peekGlyph, CGFloat(law.peek.glyph), accuracy: Self.accuracy)
            XCTAssertEqual(layout.peekCenter.x, CGFloat(law.peek.center.x), accuracy: Self.accuracy)
            XCTAssertEqual(layout.peekCenter.y, CGFloat(law.peek.center.y), accuracy: Self.accuracy)
            XCTAssertEqual(layout.drawsCornerBadge, law.battery.drawn)
            XCTAssertEqual(layout.drawsCornerBadge, law.phone.drawn, "la batterie et le glyphe d'état partagent leur seuil")
            XCTAssertEqual(layout.batteryIconWidth, CGFloat(law.battery.iconWidth), accuracy: Self.accuracy)
            XCTAssertEqual(layout.batteryIconHeight, CGFloat(law.battery.iconHeight), accuracy: Self.accuracy)
            XCTAssertEqual(layout.batteryShowsLevel, law.battery.showsLevel)
            XCTAssertEqual(layout.cornerGlyph, CGFloat(law.phone.glyph), accuracy: Self.accuracy)
            XCTAssertEqual(layout.drawsOrbit, law.orbit.drawn)
            XCTAssertEqual(layout.orbitFontSize, CGFloat(law.orbit.fontSize), accuracy: Self.accuracy)
            XCTAssertEqual(layout.orbitRadius, CGFloat(law.orbit.radius), accuracy: Self.accuracy)
            XCTAssertEqual(layout.orbitSide, CGFloat(law.orbit.side), accuracy: Self.accuracy)
            XCTAssertEqual(layout.orbitReach, CGFloat(law.orbit.reach), accuracy: Self.accuracy)
        }
    }

    // MARK: - Les ancres

    func test_presenceAndCircle_sitOnTheFootprintCircleAt45Degrees_eachTheMirrorOfTheOther() {
        for footprint: CGFloat in [28, 44, 52, 88] {
            let layout = AvatarBadgeLayout(footprint: footprint)
            let radius = footprint / 2
            let presence = layout.presenceCenter
            let circle = layout.circleCenter
            let reach = ((presence.x - radius) * (presence.x - radius) + (presence.y - radius) * (presence.y - radius))
                .squareRoot()

            XCTAssertEqual(reach, radius, accuracy: Self.accuracy, "le point se centre SUR le cercle de l'empreinte")
            XCTAssertEqual(presence.x, presence.y, accuracy: Self.accuracy, "à 45°, en bas côté fin")
            XCTAssertEqual(circle.x + presence.x, footprint, accuracy: Self.accuracy, "le cercle en est le miroir, côté début")
            XCTAssertEqual(circle.y, presence.y, accuracy: Self.accuracy)
        }
    }

    /// 👀 prend le coin haut, côté fin (#26257) : au-dessus de la présence, face à la pastille de cercle.
    func test_peek_sitsAtTheTopTrailingCorner_aboveThePresenceDot() {
        let layout = AvatarBadgeLayout(footprint: 44)

        XCTAssertEqual(layout.peekDiameter, 17.6, accuracy: Self.accuracy)
        XCTAssertEqual(layout.peekGlyph, 11.97, accuracy: Self.accuracy)
        XCTAssertEqual(layout.peekCenter.x, layout.presenceCenter.x, accuracy: Self.accuracy)
        XCTAssertEqual(layout.peekCenter.y + layout.presenceCenter.y, 44, accuracy: Self.accuracy, "le miroir haut du point")
        XCTAssertEqual(layout.peekCenter.x + layout.circleCenter.x, 44, accuracy: Self.accuracy, "l'opposé de la pastille de cercle")
    }

    func test_hereDot_isLargerThanThePresenceDot_onTheSameAnchor() {
        let layout = AvatarBadgeLayout(footprint: 44)

        XCTAssertEqual(layout.presenceDiameter(here: true), 13.2, accuracy: Self.accuracy)
        XCTAssertGreaterThan(layout.presenceDiameter(here: true), layout.presenceDiameter())
    }

    func test_mood_takesThePresenceCorner_itsFarAngleOverhangingTheFootprint() {
        let layout = AvatarBadgeLayout(footprint: 44)
        let overhang = CGFloat(AvatarAdornments.resolve(nominal: 44).mood.overhang)
        let farAngle = layout.moodCenter.x + layout.moodSide / 2

        XCTAssertEqual(overhang, 2.64, accuracy: Self.accuracy)
        XCTAssertEqual(farAngle, 44 + overhang, accuracy: Self.accuracy)
        XCTAssertEqual(layout.moodCenter.x, layout.moodCenter.y, accuracy: Self.accuracy)
        XCTAssertEqual(layout.moodGlyph, 12.01, accuracy: Self.accuracy)
    }

    func test_mood_neverSmallerThanTheCircleBadgeItFaces() {
        for footprint: CGFloat in [28, 32, 44, 88, 112] {
            let layout = AvatarBadgeLayout(footprint: footprint)
            XCTAssertGreaterThanOrEqual(layout.moodSide, layout.circleDiameter, "empreinte \(footprint)")
        }
    }

    // MARK: - Les coins

    func test_cornerOverhang_pointsOutwardsAtEachOfTheFourCorners() {
        let layout = AvatarBadgeLayout(footprint: 44)

        XCTAssertEqual(layout.overhang(at: .topLeading).width, -3.52, accuracy: Self.accuracy)
        XCTAssertEqual(layout.overhang(at: .topLeading).height, -1.76, accuracy: Self.accuracy)
        XCTAssertEqual(layout.overhang(at: .topTrailing).width, 3.52, accuracy: Self.accuracy)
        XCTAssertEqual(layout.overhang(at: .topTrailing).height, -1.76, accuracy: Self.accuracy)
        XCTAssertEqual(layout.overhang(at: .bottomLeading).width, -3.52, accuracy: Self.accuracy)
        XCTAssertEqual(layout.overhang(at: .bottomLeading).height, 1.76, accuracy: Self.accuracy)
        XCTAssertEqual(layout.overhang(at: .bottomTrailing).width, 3.52, accuracy: Self.accuracy)
        XCTAssertEqual(layout.overhang(at: .bottomTrailing).height, 1.76, accuracy: Self.accuracy)
    }

    func test_corner_alignsItsBadgeOnItsOwnCorner() {
        XCTAssertEqual(AvatarBadgeCorner.topLeading.alignment, .topLeading)
        XCTAssertEqual(AvatarBadgeCorner.topTrailing.alignment, .topTrailing)
        XCTAssertEqual(AvatarBadgeCorner.bottomLeading.alignment, .bottomLeading)
        XCTAssertEqual(AvatarBadgeCorner.bottomTrailing.alignment, .bottomTrailing)
    }

    /// Le décalage se dit en début et fin de ligne, que SwiftUI mire ; la boîte garde la taille de l'empreinte.
    func test_shift_movesTowardsTheTrailingEdge_withoutResizingTheBox() {
        let insets = AvatarBadgeShift.insets(x: 12, y: -8)

        XCTAssertEqual(insets.leading, 12)
        XCTAssertEqual(insets.trailing, -12)
        XCTAssertEqual(insets.top, -8)
        XCTAssertEqual(insets.bottom, 8)
    }

    // MARK: - Les seuils

    func test_thresholds_whatIsTooSmallToReadIsNotDrawn() {
        XCTAssertFalse(AvatarBadgeLayout(footprint: 27).drawsCircle)
        XCTAssertTrue(AvatarBadgeLayout(footprint: 28).drawsCircle)
        XCTAssertFalse(AvatarBadgeLayout(footprint: 27).drawsPeek)
        XCTAssertTrue(AvatarBadgeLayout(footprint: 28).drawsPeek)
        XCTAssertFalse(AvatarBadgeLayout(footprint: 35).drawsCornerBadge)
        XCTAssertTrue(AvatarBadgeLayout(footprint: 36).drawsCornerBadge)
        XCTAssertFalse(AvatarBadgeLayout(footprint: 39).drawsOrbit)
        XCTAssertTrue(AvatarBadgeLayout(footprint: 40).drawsOrbit)
    }

    func test_batteryLevel_isWrittenOnlyInABatteryWideEnoughToReadIt() {
        XCTAssertFalse(AvatarBadgeLayout(footprint: 35).batteryShowsLevel, "pas de batterie, donc pas de chiffre")
        XCTAssertFalse(AvatarBadgeLayout(footprint: 36).batteryShowsLevel)
        XCTAssertFalse(AvatarBadgeLayout(footprint: 47).batteryShowsLevel)
        XCTAssertTrue(AvatarBadgeLayout(footprint: 48).batteryShowsLevel)
    }

    func test_presenceAndMood_areDrawnAtEverySize_downToTheirFloor() {
        let tiny = AvatarBadgeLayout(footprint: 16)

        XCTAssertEqual(tiny.presenceDiameter(), 6, accuracy: Self.accuracy)
        XCTAssertEqual(tiny.moodSide, CGFloat(AvatarAdornments.Law.moodMinSide), accuracy: Self.accuracy)
        XCTAssertEqual(tiny.rim, 1.5, accuracy: Self.accuracy)
    }

    func test_aFootprintWithoutSize_wearsNothing() {
        for footprint: CGFloat in [0, -12, .nan, .infinity] {
            let layout = AvatarBadgeLayout(footprint: footprint)

            XCTAssertEqual(layout.rim, 0)
            XCTAssertEqual(layout.presenceDiameter(), 0)
            XCTAssertEqual(layout.presenceDiameter(here: true), 0)
            XCTAssertEqual(layout.moodSide, 0)
            XCTAssertEqual(layout.circleDiameter, 0)
            XCTAssertEqual(layout.batteryIconWidth, 0)
            XCTAssertEqual(layout.cornerGlyph, 0)
            XCTAssertEqual(layout.orbitSide, 0)
            XCTAssertEqual(layout.peekDiameter, 0)
            XCTAssertFalse(layout.drawsPeek)
            XCTAssertFalse(layout.drawsCircle)
            XCTAssertFalse(layout.drawsCornerBadge)
            XCTAssertFalse(layout.drawsOrbit)
        }
    }

    // MARK: - Le plafond, pour ce qui se montre hors d'un avatar

    func test_legend_isTheLawAtItsCeiling() {
        let legend = AvatarBadgeLayout.legend

        XCTAssertEqual(AvatarBadgeLayout.legendFootprint, 116.74, accuracy: Self.accuracy)
        XCTAssertEqual(legend.footprint, AvatarBadgeLayout.legendFootprint)
        XCTAssertEqual(legend.batteryIconWidth, CGFloat(AvatarAdornments.Law.batteryMaxWidth), accuracy: Self.accuracy)
        XCTAssertEqual(legend.batteryIconHeight, 16.19, accuracy: Self.accuracy)
        XCTAssertEqual(legend.cornerGlyph, CGFloat(AvatarAdornments.Law.phoneMaxGlyph), accuracy: Self.accuracy)
        XCTAssertEqual(legend.circleDiameter, CGFloat(AvatarAdornments.Law.circleMaxDiameter), accuracy: Self.accuracy)
        XCTAssertEqual(legend.rim, CGFloat(AvatarAdornments.Law.rimMax), accuracy: Self.accuracy)
        XCTAssertTrue(legend.batteryShowsLevel)
    }

    func test_legend_isTheSmallestFootprintWhereEveryBoundedBadgeIsAtItsMaximum() {
        let below = AvatarBadgeLayout(footprint: AvatarBadgeLayout.legendFootprint - 4)
        let beyond = AvatarBadgeLayout(footprint: AvatarBadgeLayout.legendFootprint + 40)

        XCTAssertLessThan(below.circleDiameter, AvatarBadgeLayout.legend.circleDiameter)
        XCTAssertEqual(beyond.circleDiameter, AvatarBadgeLayout.legend.circleDiameter, accuracy: Self.accuracy)
        XCTAssertEqual(beyond.batteryIconWidth, AvatarBadgeLayout.legend.batteryIconWidth, accuracy: Self.accuracy)
        XCTAssertEqual(beyond.cornerGlyph, AvatarBadgeLayout.legend.cornerGlyph, accuracy: Self.accuracy)
        XCTAssertEqual(beyond.rim, AvatarBadgeLayout.legend.rim, accuracy: Self.accuracy)
    }

    // MARK: - La décoration écarte tout ce que porte l'avatar (#20532)

    func test_orbit_onABareAvatar_startsBeyondTheStoryRing() {
        let layout = AvatarBadgeLayout(footprint: 44)

        XCTAssertEqual(layout.orbitRadius, 33, accuracy: Self.accuracy)
        XCTAssertEqual(layout.orbitSide, 82, accuracy: Self.accuracy)
        XCTAssertEqual(layout.orbitReach, 15, accuracy: Self.accuracy)
    }

    /// À quelle distance du cercle PEINT par la décoration commence chaque badge, son fond compris, sans le liseré.
    private func gaps(_ layout: AvatarBadgeLayout, outerRadius: CGFloat) -> [String: CGFloat] {
        let half = layout.footprint / 2
        func gap(_ x: CGFloat, _ y: CGFloat, _ radius: CGFloat) -> CGFloat { hypot(x - half, y - half) - radius - outerRadius }
        let battery = layout.overhang(at: .topLeading, holding: .battery)
        let phone = layout.overhang(at: .topLeading)
        let law = AvatarAdornments.Law.self
        let capsule = CGSize(width: layout.batteryIconWidth + 2 * layout.rim * CGFloat(law.plateBatteryXRims),
                             height: layout.batteryIconHeight + 2 * layout.rim * CGFloat(law.plateBatteryYRims))
        let disc = layout.cornerGlyph / 2 + layout.rim * CGFloat(law.plateDiscRims)
        return [
            "présence": gap(layout.presenceCenter.x, layout.presenceCenter.y, layout.presenceDiameter() / 2),
            "humeur": gap(layout.moodCenter.x, layout.moodCenter.y, layout.moodSide / 2),
            "cercle": gap(layout.circleCenter.x, layout.circleCenter.y, layout.circleDiameter / 2),
            "épiage": gap(layout.peekCenter.x, layout.peekCenter.y, layout.peekDiameter / 2),
            "batterie": gap(battery.width + capsule.width - capsule.height / 2, battery.height + capsule.height / 2,
                            capsule.height / 2),
            "téléphone": gap(phone.width + disc, phone.height + disc, disc),
        ]
    }

    /// Décision du porteur du 24/11 : jamais sur le cadre. Le cadre d'un avatar iOS peint une boîte de `d / 0,84`.
    func test_underARing_everyBadgeIsOutsideWhatTheRingPaints_atEverySize() throws {
        let ring = try XCTUnwrap(AvatarRingCatalog.shared.packs.flatMap(\.rings).first { $0.decor == nil })
        for footprint: CGFloat in [28, 32, 36, 44, 52, 72, 88, 104, 112] {
            let radius = try XCTUnwrap(AvatarBadgeLayout.decoratedOuterRadius(ring: ring, footprint: footprint))
            let layout = AvatarBadgeLayout(footprint: footprint, outerRadius: radius)
            for (badge, gap) in gaps(layout, outerRadius: radius) {
                XCTAssertEqual(gap, layout.rim, accuracy: 0.01, "\(badge) à \(footprint) : contre le cadre, au liseré près")
            }
        }
    }

    func test_decoratedSpill_countsTheBadges_andNothingWithoutARing() throws {
        let ring = try XCTUnwrap(AvatarRingCatalog.shared.packs.flatMap(\.rings).first { $0.decor == nil })
        let layout = AvatarBadgeLayout(footprint: 88,
                                       outerRadius: AvatarBadgeLayout.decoratedOuterRadius(ring: ring, footprint: 88))
        let spill = AvatarBadgeLayout.decoratedSpill(ring, footprint: 88)

        XCTAssertGreaterThanOrEqual(spill, layout.moodReach)
        XCTAssertGreaterThanOrEqual(spill, layout.circleCenter.y + layout.circleDiameter / 2 + layout.rim - 88)
        XCTAssertGreaterThan(spill, AvatarRingGeometry.spill(ring, avatarSize: 88), "les badges dépassent le cadre")
        XCTAssertEqual(AvatarBadgeLayout.decoratedSpill(nil, footprint: 88), 0)
    }

    func test_outerRadius_movesEveryBadge_andResizesNone() {
        let bare = AvatarBadgeLayout(footprint: 44)
        let decorated = AvatarBadgeLayout(footprint: 44, outerRadius: 40)

        XCTAssertEqual(decorated.orbitRadius, 45.5, accuracy: Self.accuracy)
        XCTAssertEqual(decorated.orbitSide, 107, accuracy: Self.accuracy)
        XCTAssertEqual(decorated.orbitReach, 27.5, accuracy: Self.accuracy)
        XCTAssertEqual(decorated.orbitFontSize, bare.orbitFontSize)
        XCTAssertEqual(decorated.rim, bare.rim)
        XCTAssertEqual(decorated.presenceDiameter(), bare.presenceDiameter())
        XCTAssertEqual(decorated.presenceDiameter(here: true), bare.presenceDiameter(here: true))
        XCTAssertEqual(decorated.moodSide, bare.moodSide)
        XCTAssertEqual(decorated.moodGlyph, bare.moodGlyph)
        XCTAssertEqual(decorated.circleDiameter, bare.circleDiameter)
        XCTAssertEqual(decorated.peekDiameter, bare.peekDiameter)
        XCTAssertEqual(decorated.batteryIconWidth, bare.batteryIconWidth)
        XCTAssertEqual(decorated.cornerGlyph, bare.cornerGlyph)

        XCTAssertGreaterThan(decorated.presenceCenter.x, bare.presenceCenter.x)
        XCTAssertGreaterThan(decorated.moodCenter.y, bare.moodCenter.y)
        XCTAssertLessThan(decorated.circleCenter.x, bare.circleCenter.x)
        XCTAssertLessThan(decorated.peekCenter.y, bare.peekCenter.y)
        for content in [AvatarCornerContent.battery, .disc] {
            XCTAssertLessThan(decorated.overhang(at: .topLeading, holding: content).width,
                              bare.overhang(at: .topLeading, holding: content).width)
        }
    }

    func test_outerRadius_farInsideTheFootprint_changesNothing() {
        let bare = AvatarBadgeLayout(footprint: 44)
        let layout = AvatarBadgeLayout(footprint: 44, outerRadius: 8)

        XCTAssertEqual(layout.orbitRadius, bare.orbitRadius)
        XCTAssertEqual(layout.presenceCenter, bare.presenceCenter)
        XCTAssertEqual(layout.moodCenter, bare.moodCenter)
        XCTAssertEqual(layout.circleCenter, bare.circleCenter)
        XCTAssertEqual(layout.overhang(at: .topLeading, holding: .battery), bare.overhang(at: .topLeading, holding: .battery))
    }

    func test_decoratedOuterRadius_withoutARing_isNil() {
        XCTAssertNil(AvatarBadgeLayout.decoratedOuterRadius(ring: nil, footprint: 44))
    }

    func test_decoratedOuterRadius_withARing_isHalfOfWhatTheRingPaints() throws {
        let ring = try XCTUnwrap(AvatarRingCatalog.shared.packs.flatMap(\.rings).first { $0.decor == nil })
        let radius = try XCTUnwrap(AvatarBadgeLayout.decoratedOuterRadius(ring: ring, footprint: 84))

        XCTAssertEqual(radius, AvatarRingGeometry.decoratedSide(avatarSize: 84) / 2, accuracy: Self.accuracy)
        XCTAssertGreaterThan(radius, 84 / 2, "un contour peint au-delà de l'empreinte")
    }

    // MARK: - L'égalité

    func test_equality_followsTheFootprintAndTheDecoration() {
        XCTAssertEqual(AvatarBadgeLayout(footprint: 44), AvatarBadgeLayout(footprint: 44))
        XCTAssertNotEqual(AvatarBadgeLayout(footprint: 44), AvatarBadgeLayout(footprint: 52))
        XCTAssertNotEqual(AvatarBadgeLayout(footprint: 44), AvatarBadgeLayout(footprint: 44, outerRadius: 40))
    }

    func test_context_projectsTheLawOnTheSizeTheHostAsksFor() {
        XCTAssertEqual(AvatarContext.conversationList.badgeLayout, AvatarBadgeLayout(footprint: 52))
        XCTAssertEqual(AvatarContext.storyTray.badgeLayout, AvatarBadgeLayout(footprint: 88))
        XCTAssertEqual(AvatarContext.custom(44).badgeLayout, AvatarBadgeLayout(footprint: 44))
    }
}

private struct AvatarBadgeControl {
    let footprint: CGFloat
    let rim: CGFloat
    let presence: CGFloat
    let mood: CGFloat
    let circle: CGFloat
    let batteryWidth: CGFloat
    let batteryHeight: CGFloat
    let showsLevel: Bool
    let cornerGlyph: CGFloat
    let orbitFont: CGFloat
}
