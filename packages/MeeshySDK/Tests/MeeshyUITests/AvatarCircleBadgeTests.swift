import XCTest
import SwiftUI
@testable import MeeshyUI
@testable import MeeshySDK

/// La pastille de cercle (#20178) : en bas à gauche de l'avatar d'une personne de mes cercles, la présence restant en
/// bas à droite. Rien hors cercle, rien sans donnée servie, un seul site de rendu.
@MainActor
final class AvatarCircleBadgeTests: XCTestCase {

    func test_shownLevel_outsideAnyCircle_isNil() {
        XCTAssertNil(AvatarCircleBadge.shownLevel(nil))
        XCTAssertNil(AvatarCircleBadge.shownLevel(.public))
    }

    func test_shownLevel_forEveryCircle_isThatCircle() {
        for level in [RelationLevel.community, .acquaintance, .friend, .close, .blood] {
            XCTAssertEqual(AvatarCircleBadge.shownLevel(level), level)
        }
    }

    func test_glyph_isTheAudienceGlyphOfTheSameCircle() {
        XCTAssertEqual(AvatarCircleBadge.glyph(.community), PostVisibility.community.icon)
        XCTAssertEqual(AvatarCircleBadge.glyph(.acquaintance), PostVisibility.acquaintances.icon)
        XCTAssertEqual(AvatarCircleBadge.glyph(.friend), PostVisibility.friends.icon)
        XCTAssertEqual(AvatarCircleBadge.glyph(.close), PostVisibility.close.icon)
        XCTAssertEqual(AvatarCircleBadge.glyph(.blood), PostVisibility.blood.icon)
    }

    func test_centre_mirrorsThePresenceDot_onTheLeadingSide() {
        let layout = AvatarBadgeLayout(footprint: 52)
        XCTAssertEqual(layout.circleCenter.x, layout.footprint - layout.presenceCenter.x, accuracy: 0.001)
        XCTAssertEqual(layout.circleCenter.y, layout.presenceCenter.y, accuracy: 0.001)
    }

    func test_drawsCircle_onlyOnAnAvatarLargeEnoughToReadTheGlyph() {
        let threshold = CGFloat(AvatarAdornments.Law.circleMinAvatar)
        XCTAssertFalse(AvatarBadgeLayout(footprint: threshold - 1).drawsCircle)
        XCTAssertTrue(AvatarBadgeLayout(footprint: threshold).drawsCircle)
    }

    func test_diameter_staysAPastille_fromTheRowToTheProfileHero() {
        XCTAssertEqual(AvatarBadgeLayout(footprint: 28).circleDiameter, 28 * CGFloat(AvatarAdornments.Law.circleRatio),
                       accuracy: 0.001, "#24850 : sur l'avatar d'un message, la pastille garde la proportion")
        XCTAssertEqual(AvatarBadgeLayout(footprint: 20).circleDiameter, CGFloat(AvatarAdornments.Law.circleMinDiameter))
        XCTAssertEqual(AvatarBadgeLayout(footprint: 52).circleDiameter, 52 * CGFloat(AvatarAdornments.Law.circleRatio),
                       accuracy: 0.001)
        XCTAssertEqual(AvatarBadgeLayout(footprint: 160).circleDiameter, CGFloat(AvatarAdornments.Law.circleMaxDiameter))
    }

    func test_levels_resolveOnlyTheServedPeople() {
        let levels = AvatarCircleLevels(["u1": .friend, "u2": .public])
        XCTAssertEqual(levels.level(for: "u1"), .friend)
        XCTAssertNil(levels.level(for: "u2"))
        XCTAssertNil(levels.level(for: "u3"))
        XCTAssertNil(levels.level(for: nil))
        XCTAssertNil(levels.level(for: ""))
        XCTAssertNil(AvatarCircleLevels.none.level(for: "u1"))
    }

    func test_spokenName_carriesTheCircle() {
        let spoken = MeeshyAvatar.spokenName(name: "Nour", moodEmoji: nil, isHere: false, circle: .close)
        XCTAssertTrue(spoken.hasPrefix("Nour, "))
        XCTAssertTrue(spoken.contains(AvatarCircleBadge.spoken(.close)))
    }

    func test_spokenName_withoutCircle_isUnchanged() {
        XCTAssertEqual(MeeshyAvatar.spokenName(name: "Nour", moodEmoji: nil, isHere: false, circle: nil), "Nour")
    }

    /// Un seul site de rendu : la pastille se peint dans `MeeshyAvatar`, et aucune autre vue du SDK ne la redessine.
    func test_theBadge_isDrawnByTheAvatarOnly() throws {
        let sources = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI")
        let enumerator = FileManager.default.enumerator(at: sources, includingPropertiesForKeys: nil)
        var drawers: [String] = []
        while let url = enumerator?.nextObject() as? URL {
            guard url.pathExtension == "swift" else { continue }
            let source = try String(contentsOf: url, encoding: .utf8)
            if source.contains("AvatarCircleBadgeView(") { drawers.append(url.lastPathComponent) }
        }
        XCTAssertEqual(drawers, ["MeeshyAvatar.swift"])
    }
    /// 2026-12-04 — la pastille ne reçoit le doigt que si l'app sait ouvrir « Notre cercle » ET que l'avatar dit qui.
    func test_touchSide_leavesTheAvatarToItsOwnTap() {
        for avatarSize: CGFloat in [28, 36, 44, 48, 56, 72, 100, 120, 160] {
            let layout = AvatarBadgeLayout(footprint: avatarSize)
            let diameter = layout.circleDiameter
            let side = AvatarCircleBadge.touchSide(layout: layout)
            XCTAssertGreaterThanOrEqual(side, diameter, "la zone ne rogne jamais le dessin (avatar \(avatarSize))")
            XCTAssertLessThanOrEqual(side, 44, "jamais au-delà de la cible de 44 pt (avatar \(avatarSize))")
            XCTAssertLessThanOrEqual(side, avatarSize / 2, "la pastille ne prend que son coin (avatar \(avatarSize))")
        }
    }

    func test_touchSide_onAListAvatar_isFarSmallerThanTheOldFortyFourPointSquare() {
        XCTAssertEqual(AvatarCircleBadge.touchSide(layout: AvatarBadgeLayout(footprint: 48)), 19.2, accuracy: 0.001)
    }

    func test_touchSide_onALargeAvatar_reachesTheFullTapTarget() {
        XCTAssertEqual(AvatarCircleBadge.touchSide(layout: AvatarBadgeLayout(footprint: 120)), 44)
    }

    func test_isTappable_onlyWithTheAppActionAndAPerson() {
        XCTAssertTrue(AvatarCircleBadge.isTappable(hasAction: true, userId: "u1"))
        XCTAssertFalse(AvatarCircleBadge.isTappable(hasAction: false, userId: "u1"))
        XCTAssertFalse(AvatarCircleBadge.isTappable(hasAction: true, userId: nil))
        XCTAssertFalse(AvatarCircleBadge.isTappable(hasAction: true, userId: ""))
    }

    func test_openLabel_isSaid() {
        XCTAssertFalse(AvatarCircleBadge.openLabel.isEmpty)
    }
}
