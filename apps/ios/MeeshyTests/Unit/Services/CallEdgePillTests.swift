import XCTest
import SwiftUI
@testable import Meeshy

/// #24310 — la vignette poussée contre un bord gauche ou droit devient une pilule collée à ce bord, qui
/// porte le réseau et la durée ; tirée hors du bord, elle redevient la vignette. Les deux passages se
/// morphent sous le doigt.
@MainActor
final class CallEdgePillTests: XCTestCase {

    private let width: CGFloat = 402

    // MARK: - Contre quel bord, et de combien

    func test_overshoot_isHowFarTheVignetteGoesPastTheNearestSide() {
        let inside = CGRect(x: 280, y: 300, width: 96, height: 160)
        XCTAssertEqual(CallEdgePill.overshoot(of: inside, containerWidth: width).amount, 0)
        let pastRight = CGRect(x: 330, y: 300, width: 96, height: 160)
        XCTAssertEqual(CallEdgePill.overshoot(of: pastRight, containerWidth: width).edge, .trailing)
        XCTAssertEqual(CallEdgePill.overshoot(of: pastRight, containerWidth: width).amount, 24, accuracy: 0.001)
        let pastLeft = CGRect(x: -30, y: 300, width: 96, height: 160)
        XCTAssertEqual(CallEdgePill.overshoot(of: pastLeft, containerWidth: width).edge, .leading)
        XCTAssertEqual(CallEdgePill.overshoot(of: pastLeft, containerWidth: width).amount, 30, accuracy: 0.001)
    }

    // MARK: - Le passage vignette → pilule

    /// #24371 — le doigt porte la forme jusqu'à `fingerShare` ; le ressort du lâcher fait le reste.
    func test_pushProgress_followsTheForcing_fromZeroToTheFingerShare() {
        XCTAssertEqual(CallEdgePill.pushProgress(overshoot: 0), 0)
        XCTAssertEqual(CallEdgePill.pushProgress(overshoot: CallEdgePill.pushCourse / 2), CallEdgePill.fingerShare / 2, accuracy: 0.001)
        XCTAssertEqual(CallEdgePill.pushProgress(overshoot: CallEdgePill.pushCourse), CallEdgePill.fingerShare)
        XCTAssertEqual(CallEdgePill.pushProgress(overshoot: CallEdgePill.pushCourse * 4), CallEdgePill.fingerShare, "bornée")
    }

    func test_release_forcingPastTheEdge_orAFlick_makesThePill() {
        XCTAssertTrue(CallEdgePill.becomesPill(overshoot: CallEdgePill.pushCourse, predictedOvershoot: 0))
        XCTAssertTrue(CallEdgePill.becomesPill(overshoot: 4, predictedOvershoot: CallEdgePill.flickCourse), "un jet franc vers le bord suffit")
        XCTAssertFalse(CallEdgePill.becomesPill(overshoot: 10, predictedOvershoot: 40), "frôler le bord garde la vignette")
    }

    // MARK: - La pilule

    func test_frame_isStuckToItsEdge_centredOnTheFinger_andStaysInTheSafeArea() {
        let right = CallEdgePill.frame(edge: .trailing, centerY: 400, containerSize: CGSize(width: width, height: 874), safeTop: 62, safeBottom: 34)
        XCTAssertEqual(right.maxX, width, "collée au bord droit")
        XCTAssertEqual(right.midY, 400, accuracy: 0.001)
        XCTAssertEqual(right.size, CallEdgePill.size)
        let left = CallEdgePill.frame(edge: .leading, centerY: 400, containerSize: CGSize(width: width, height: 874), safeTop: 62, safeBottom: 34)
        XCTAssertEqual(left.minX, 0, "collée au bord gauche")
        let high = CallEdgePill.frame(edge: .leading, centerY: 10, containerSize: CGSize(width: width, height: 874), safeTop: 62, safeBottom: 34)
        XCTAssertEqual(high.minY, 62, accuracy: 0.001, "elle glisse le long du bord sans passer sous l'encart haut")
        let low = CallEdgePill.frame(edge: .leading, centerY: 900, containerSize: CGSize(width: width, height: 874), safeTop: 62, safeBottom: 34)
        XCTAssertEqual(low.maxY, 874 - 34, accuracy: 0.001)
    }

    func test_pill_isARoundedRectangle_notACircle() {
        XCTAssertGreaterThan(CallEdgePill.size.width, CallEdgePill.size.height)
        XCTAssertEqual(CallEdgePill.cornerRadius, CallEdgePill.size.height / 2, accuracy: 0.001)
    }

    // MARK: - Le passage pilule → vignette

    func test_pullOff_awayFromTheEdge_turnsBackIntoTheVignette() {
        XCTAssertEqual(CallEdgePill.away(translationX: -50, edge: .trailing), 50)
        XCTAssertEqual(CallEdgePill.away(translationX: 50, edge: .trailing), 0, "vers le bord, rien ne se détache")
        XCTAssertEqual(CallEdgePill.away(translationX: 50, edge: .leading), 50)
        XCTAssertEqual(CallEdgePill.pullOffProgress(away: CallEdgePill.pullOffCourse / 2), CallEdgePill.fingerShare / 2, accuracy: 0.001)
        XCTAssertTrue(CallEdgePill.leavesEdge(away: CallEdgePill.pullOffCourse, predictedAway: 0))
        XCTAssertTrue(CallEdgePill.leavesEdge(away: 10, predictedAway: CallEdgePill.flickCourse))
        XCTAssertFalse(CallEdgePill.leavesEdge(away: 10, predictedAway: 20), "glisser le long du bord la garde pilule")
    }

    // MARK: - #24366 Jusqu'en bas, et un onglet collé au bord

    func test_pill_reachesTheBottomOfTheSafeArea() {
        let container = CGSize(width: 402, height: 874)
        let frame = CallEdgePill.frame(edge: .trailing, centerY: 2000, containerSize: container, safeTop: 62, safeBottom: 34)
        XCTAssertEqual(frame.maxY, 874 - 34, accuracy: 0.001, "seule la bande de l'indicateur d'accueil reste exclue")
    }

    func test_pillCorners_areSquareAgainstTheEdge_andRoundInside() {
        let trailing = CallEdgePill.corners(edge: .trailing, from: 20, progress: 1)
        XCTAssertEqual(trailing.topTrailing, 0)
        XCTAssertEqual(trailing.bottomTrailing, 0)
        XCTAssertEqual(trailing.topLeading, CallEdgePill.cornerRadius)
        XCTAssertEqual(trailing.bottomLeading, CallEdgePill.cornerRadius)
        let leading = CallEdgePill.corners(edge: .leading, from: 20, progress: 1)
        XCTAssertEqual(leading.topLeading, 0)
        XCTAssertEqual(leading.bottomLeading, 0)
        XCTAssertEqual(leading.topTrailing, CallEdgePill.cornerRadius)
    }

    func test_pillCorners_eachTravelToItsOwnValue_duringTheMorph() {
        XCTAssertEqual(CallEdgePill.corners(edge: .trailing, from: 20, progress: 0), .uniform(20), "la vignette garde ses quatre coins")
        let half = CallEdgePill.corners(edge: .trailing, from: 20, progress: 0.5)
        XCTAssertEqual(half.topTrailing, 10, accuracy: 0.001)
        XCTAssertEqual(half.topLeading, 20 + (CallEdgePill.cornerRadius - 20) / 2, accuracy: 0.001)
        XCTAssertEqual(half.smallest, 10, accuracy: 0.001)
    }

    func test_pillAndVignette_drawTheTabShape() throws {
        let pill = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallEdgePillView.swift"))
        XCTAssertTrue(pill.contains(".meeshyGlass(in: CallEdgeTabShape(corners: corners)"))
        let bubble = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallBubbleView.swift"))
        XCTAssertTrue(bubble.contains(".clipShape(CallEdgeTabShape(corners: corners))"), "la vignette se découpe coin par coin")
        XCTAssertTrue(bubble.contains("CallEdgePill.pose("), "les coins de la vignette viennent de CallEdgePill.corners, par la pose")
    }

    // MARK: - Câblage

    func test_pill_carriesTheNetworkAndTheDuration_inKitColours() throws {
        let pill = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallEdgePillView.swift"))
        XCTAssertTrue(pill.contains("CallSignalGlyph(strength:"), "le réseau, toujours montré")
        XCTAssertTrue(pill.contains("CallDurationClock"), "la durée, à la seconde")
        XCTAssertTrue(pill.contains(".meeshyGlass("), "le verre du kit")
        XCTAssertFalse(pill.contains("Color(hex:"))
        XCTAssertTrue(pill.contains(".accessibilityElement(children: .combine)"))
    }

    func test_vignette_morphsIntoThePill_andBack() throws {
        let bubble = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallBubbleView.swift"))
        XCTAssertTrue(bubble.contains("CallEdgePillView("))
        XCTAssertTrue(bubble.contains("CallEdgePill.becomesPill("))
        XCTAssertTrue(bubble.contains("CallEdgePill.leavesEdge("))
        XCTAssertTrue(bubble.contains("vignette: docked, pill: pillFrame"), "le cadre passe de l'un à l'autre")
        XCTAssertTrue(bubble.contains("progress: edgeMorph"))
    }
    // MARK: - #24371 Une seule forme, dont le cadre et les coins s'animent

    func test_morphPose_isTheVignetteAtZero_andThePillAtOne() {
        let vignette = CGRect(x: 290, y: 500, width: 96, height: 160)
        let pill = CGRect(x: 298, y: 562, width: 104, height: 36)
        let start = CallEdgePill.pose(vignette: vignette, pill: pill, edge: .trailing, vignetteRadius: 20, progress: 0)
        XCTAssertEqual(start.frame, vignette)
        XCTAssertEqual(start.corners, .uniform(20))
        let end = CallEdgePill.pose(vignette: vignette, pill: pill, edge: .trailing, vignetteRadius: 20, progress: 1)
        XCTAssertEqual(end.frame, pill)
        XCTAssertEqual(end.corners, CallEdgePill.corners(edge: .trailing, from: 20, progress: 1))
    }

    /// Ce que SwiftUI fait de l'animation entre deux poses : chaque image intermédiaire est une forme entre
    /// les deux, cadre et coins compris — jamais la vignette puis la pilule.
    func test_morphPose_animatesFrameCornersAndProgress_together() {
        let vignette = CGRect(x: 290, y: 500, width: 96, height: 160)
        let pill = CGRect(x: 298, y: 562, width: 104, height: 36)
        let start = CallEdgePill.pose(vignette: vignette, pill: pill, edge: .trailing, vignetteRadius: 20, progress: 0)
        let end = CallEdgePill.pose(vignette: vignette, pill: pill, edge: .trailing, vignetteRadius: 20, progress: 1)
        var delta = end.animatableData
        delta -= start.animatableData
        delta.scale(by: 0.5)
        delta += start.animatableData
        var mid = start
        mid.animatableData = delta
        XCTAssertEqual(mid.progress, 0.5, accuracy: 0.001)
        XCTAssertEqual(mid.frame.width, 100, accuracy: 0.001)
        XCTAssertEqual(mid.frame.height, 98, accuracy: 0.001)
        XCTAssertEqual(mid.frame.minX, 294, accuracy: 0.001)
        XCTAssertEqual(mid.frame.minY, 531, accuracy: 0.001)
        let expected = CallEdgePill.corners(edge: .trailing, from: 20, progress: 0.5)
        XCTAssertEqual(mid.corners.topTrailing, expected.topTrailing, accuracy: 0.001)
        XCTAssertEqual(mid.corners.topLeading, expected.topLeading, accuracy: 0.001)
    }

    /// Le doigt s'arrête au bord de l'écran : une vignette petite (90 pt), tenue près de son centre et poussée
    /// lentement jusqu'au bord, ne le dépasse que d'environ la moitié de sa largeur. La course qui décide la pilule
    /// doit tenir dans cette moitié, sinon seule une poussée jetée la fait.
    func test_slowPush_stoppedByTheScreenEdge_reachesThePill() {
        let resting = CGRect(x: 292, y: 120, width: 90, height: 160)
        let grabbedX = resting.midX + 15
        let pushed = resting.offsetBy(dx: width - grabbedX, dy: 0)
        let overshoot = CallEdgePill.overshoot(of: pushed, containerWidth: width).amount
        XCTAssertTrue(CallEdgePill.becomesPill(overshoot: overshoot, predictedOvershoot: overshoot),
                      "poussée lente jusqu'au bord (\(overshoot) pt au-delà) : la vignette revenait au lâcher")
    }

    /// Sous le doigt, la forme va vers l'autre forme sans l'atteindre : le ressort du lâcher joue le reste.
    /// Sans cette part, le geste finissait le morphe et le lâcher ne montrait qu'une image.
    func test_finger_carriesTheMorphPartWay_andTheReleaseSpringPlaysTheRest() {
        let pushedHard = CallEdgePill.pushProgress(overshoot: 1_000)
        XCTAssertGreaterThan(pushedHard, 0.3, "la forme suit le doigt")
        XCTAssertGreaterThanOrEqual(1 - pushedHard, 0.4, "vers la pilule, le ressort a encore du chemin")
        let pulledHard = CallEdgePill.pullOffProgress(away: 1_000)
        XCTAssertGreaterThan(pulledHard, 0.3)
        XCTAssertGreaterThanOrEqual(1 - pulledHard, 0.4, "vers la vignette, le ressort a encore du chemin")
    }

    /// Le ressort `callDock` (réponse 0,42 s, amorti 0,62) entre la pose sous le doigt et la pilule : à 30 i/s,
    /// au moins six images montrent une hauteur intermédiaire, à plus d'un point de l'une et de l'autre.
    func test_releaseSpring_showsAtLeastSixIntermediateFrames_atThirtyFps() throws {
        guard #available(iOS 17.0, *) else { throw XCTSkip("Spring.value(…) : iOS 17") }
        let vignette = CGRect(x: 290, y: 120, width: 90, height: 160)
        let pill = CallEdgePill.frame(edge: .trailing, centerY: vignette.midY, containerSize: CGSize(width: width, height: 874), safeTop: 62, safeBottom: 34)
        let fromPose = CallEdgePill.pose(vignette: vignette, pill: pill, edge: .trailing, vignetteRadius: 20,
                                         progress: CallEdgePill.pushProgress(overshoot: 1_000))
        let toPose = CallEdgePill.pose(vignette: vignette, pill: pill, edge: .trailing, vignetteRadius: 20, progress: 1)
        let spring = Spring(response: 0.42, dampingRatio: 0.62)
        let heights = (1...30).map { frame in
            spring.value(fromValue: fromPose.frame.height, toValue: toPose.frame.height, initialVelocity: 0, time: Double(frame) / 30)
        }
        let intermediate = heights.filter { abs($0 - toPose.frame.height) > 1 && abs($0 - fromPose.frame.height) > 1 }
        XCTAssertGreaterThanOrEqual(intermediate.count, 6, "hauteurs : \(heights)")
    }

    func test_tabShape_animatesEachCorner() {
        var shape = CallEdgeTabShape(corners: .uniform(20))
        let target = CallEdgePill.corners(edge: .leading, from: 20, progress: 1)
        shape.animatableData = CallEdgeTabShape(corners: target).animatableData
        XCTAssertEqual(shape.corners, target, "sans données animables, les coins sautaient à leur valeur finale")
    }

    func test_bubble_drawsTheVignetteAndThePill_inOneAnimatableStage() throws {
        let bubble = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallBubbleView.swift"))
        XCTAssertTrue(bubble.contains("CallEdgeMorphStage(pose:"), "une seule forme porte la vignette et la pilule")
        XCTAssertFalse(bubble.contains("if edgeMorph > 0"), "une pilule insérée à son cadre final ne partage aucune géométrie avec la vignette")
        let pill = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallEdgePillView.swift"))
        XCTAssertTrue(pill.contains("struct CallEdgeMorphStage"))
        XCTAssertTrue(pill.contains("Animatable"))
    }

    /// Mesuré (#24371) : insérer la pilule (verre, horloge) au premier pas du morphe figeait l'écran 177 ms sous le
    /// doigt — la vignette sautait de pleine taille à mi-chemin. La pilule est montée d'avance, transparente.
    func test_stage_keepsThePillMounted_soTheFirstStepOfTheMorphDoesNotFreeze() throws {
        let pill = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallEdgePillView.swift"))
        XCTAssertFalse(pill.contains("if pose.progress > 0"), "la pilule insérée au premier pas du geste figeait l'image")
        XCTAssertTrue(pill.contains(".opacity(Double(pose.progress))"))
    }
}
