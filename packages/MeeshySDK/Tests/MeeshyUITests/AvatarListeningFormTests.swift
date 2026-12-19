import XCTest
@testable import MeeshyUI
@testable import MeeshySDK

/// L'écoute ne se dessine qu'à la taille où son texte se lit (#17084) : sous le seuil de la loi des badges
/// (`AvatarAdornments`, 40 pt), elle se dit sans se peindre, et la pastille-glyphe (#16733) est retirée au lieu de
/// rester sans appelant.
@MainActor
final class AvatarListeningFormTests: XCTestCase {

    func test_overlay_atOrAboveMinimum_paintsForAKnownUser() {
        XCTAssertTrue(AvatarListeningOverlay.paints(userId: "u1", avatarSize: 52))
        XCTAssertTrue(AvatarListeningOverlay.paints(userId: "u1", avatarSize: 40))
    }

    func test_overlay_belowMinimum_paintsNothing() {
        XCTAssertFalse(AvatarListeningOverlay.paints(userId: "u1", avatarSize: 39))
        XCTAssertFalse(AvatarListeningOverlay.paints(userId: "u1", avatarSize: 28))
    }

    func test_overlay_withoutUser_paintsNothing() {
        XCTAssertFalse(AvatarListeningOverlay.paints(userId: nil, avatarSize: 52))
        XCTAssertFalse(AvatarListeningOverlay.paints(userId: "", avatarSize: 52))
    }

    // MARK: - L'orbite (#19854)

    func test_orbit_lettersStartBeyondTheStoryRing_andNeverCoverTheAvatar() {
        for size: CGFloat in [40, 52, 64, 96] {
            let layout = AvatarBadgeLayout(footprint: size)
            let storyRingOuterRadius = size / 2 + CGFloat(AvatarAdornments.Law.orbitStoryRingOutset)
            let innerEdge = layout.orbitRadius - layout.orbitFontSize / 2
            XCTAssertGreaterThan(innerEdge, storyRingOuterRadius)
            XCTAssertGreaterThan(storyRingOuterRadius, size / 2)
            XCTAssertGreaterThan(layout.orbitSide, size)
        }
    }

    func test_orbit_aroundADecoration_startsBeyondWhatItPaints() {
        let bare = AvatarBadgeLayout(footprint: 80)
        let decorated = AvatarBadgeLayout(footprint: 80, outerRadius: 60)
        XCTAssertGreaterThan(decorated.orbitRadius - decorated.orbitFontSize / 2, 60)
        XCTAssertGreaterThan(decorated.orbitRadius, bare.orbitRadius)
        XCTAssertEqual(decorated.orbitFontSize, bare.orbitFontSize, "la décoration écarte l'orbite, elle ne la grossit pas")
    }

    func test_orbit_belowTheLawThreshold_isSpokenNotDrawn() {
        XCTAssertFalse(AvatarBadgeLayout(footprint: 39).drawsOrbit)
        XCTAssertTrue(AvatarBadgeLayout(footprint: 40).drawsOrbit)
        XCTAssertTrue(AvatarListeningOverlay.mounts(userId: "u1"), "l'écoute se monte à toute taille : elle se DIT")
        XCTAssertFalse(AvatarListeningOverlay.mounts(userId: nil))
        XCTAssertFalse(AvatarListeningOverlay.mounts(userId: ""))
    }

    func test_orbit_aShortTitle_isKeptWhole() {
        let characters = Array("♪ Formidable")
        let widths = characters.map { _ in CGFloat(5) }
        XCTAssertEqual(AvatarListeningOrbitLayout.fitted(characters, widths: widths, circumference: 200, ellipsisWidth: 5),
                       characters)
    }

    func test_orbit_aLongTitle_isCutToTheTurn_withAnEllipsis_leavingTheClosingGap() {
        let characters = Array(String(repeating: "a", count: 100))
        let widths = characters.map { _ in CGFloat(5) }
        let shown = AvatarListeningOrbitLayout.fitted(characters, widths: widths, circumference: 200, ellipsisWidth: 5)
        XCTAssertEqual(shown.last, "…")
        XCTAssertLessThanOrEqual(CGFloat(shown.count) * 5, 200 * (1 - AvatarListeningOrbitLayout.closingGap))
    }

    func test_theLiveListening_turnsAroundTheAvatar_insteadOfCoveringItsBottom() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Profile/AvatarListeningSource.swift")
        let source = try String(contentsOf: url, encoding: .utf8)
        XCTAssertTrue(source.contains("AvatarListeningOrbit(listening: band"))
        XCTAssertFalse(source.contains("AvatarListeningBand(listening: band"))
    }

    func test_theGlyphPill_isRemoved_fromTheBandSource() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Primitives/AvatarListeningBand.swift")
        let source = try String(contentsOf: url, encoding: .utf8)
        XCTAssertFalse(source.contains("glyphBody"), "la pastille sans appelant se retire (#17084)")
        XCTAssertFalse(source.contains("glyphDiameter"), "la pastille sans appelant se retire (#17084)")
    }
}
