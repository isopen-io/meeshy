import XCTest
@testable import Meeshy

/// #24156 — une seule forme réduite à la fois, et des passages élastiques entre
/// elles : réduire une vidéo mène à la vignette, un audio au bandeau ; la vignette
/// poussée contre le bord haut devient le bandeau, le bandeau tiré vers le bas
/// redevient la vignette.
@MainActor
final class CallReducedFormTests: XCTestCase {

    // MARK: - Réduire

    func test_reducedMode_videoGoesToTheVignette_audioToThePill() {
        XCTAssertEqual(CallReducedForm.reducedMode(isVideo: true), .bubble)
        XCTAssertEqual(CallReducedForm.reducedMode(isVideo: false), .pip)
    }

    // MARK: - La vignette contre le bord haut

    func test_dockProgress_isZeroFarFromTheTop_andOneAgainstIt() {
        XCTAssertEqual(CallReducedForm.dockProgress(topEdge: 300), 0)
        XCTAssertEqual(CallReducedForm.dockProgress(topEdge: 0), 1)
        XCTAssertEqual(CallReducedForm.dockProgress(topEdge: -40), 1)
        let half = CallReducedForm.dockProgress(topEdge: CallReducedForm.dockZone / 2)
        XCTAssertEqual(half, 0.5, accuracy: 0.001)
    }

    func test_vignetteRelease_reachingTheTopEdge_docksIntoThePill() {
        XCTAssertEqual(CallReducedForm.vignetteRelease(topEdge: 4, predictedTopEdge: 4), .dock)
        XCTAssertEqual(CallReducedForm.vignetteRelease(topEdge: 120, predictedTopEdge: -60), .dock, "un jet franc vers le haut suffit")
    }

    func test_vignetteRelease_elsewhere_staysAVignette() {
        XCTAssertEqual(CallReducedForm.vignetteRelease(topEdge: 200, predictedTopEdge: 180), .stay)
        XCTAssertEqual(CallReducedForm.vignetteRelease(topEdge: CallReducedForm.dockZone + 1, predictedTopEdge: CallReducedForm.dockZone + 1), .stay)
    }

    func test_vignetteOffset_pastTheTopEdge_resistsElastically() {
        XCTAssertEqual(CallReducedForm.elasticVerticalTranslation(-50, room: 100), -50, "avant le bord, le doigt mène")
        let past = CallReducedForm.elasticVerticalTranslation(-200, room: 100)
        XCTAssertLessThan(past, -100, "au-delà du bord, la vignette continue un peu")
        XCTAssertGreaterThan(past, -160, "mais résiste")
    }

    // MARK: - Le bandeau tiré vers le bas

    func test_pillPull_followsTheFingerWithResistance() {
        XCTAssertEqual(CallReducedForm.pillPullOffset(-30), 0, "vers le haut, rien")
        let pulled = CallReducedForm.pillPullOffset(100)
        XCTAssertGreaterThan(pulled, 30)
        XCTAssertLessThan(pulled, 100)
    }

    func test_pillPull_pastTheCourse_undocksIntoTheVignette() {
        XCTAssertEqual(CallReducedForm.pillRelease(translation: CallReducedForm.undockCourse + 1, predicted: 0), .undock)
        XCTAssertEqual(CallReducedForm.pillRelease(translation: 20, predicted: CallReducedForm.undockCourse * 2), .undock)
        XCTAssertEqual(CallReducedForm.pillRelease(translation: 20, predicted: 40), .settle)
        XCTAssertEqual(CallReducedForm.pillRelease(translation: -80, predicted: -200), .settle)
    }

    func test_undockedVignette_landsJustUnderTheTop() {
        XCTAssertEqual(CallReducedForm.undockedVerticalFraction, 0.12, accuracy: 0.0001)
    }

    // MARK: - La contraction vise la forme d'arrivée

    /// #24303 — la contraction porte en plus la FORME d'arrivée (`CallFormMorphTests`) ; le pivot reste.
    func test_contraction_towardTheVignette_anchorsAtItsEdgeAndHeight() {
        let trailing = CallShareCapsuleMotion.window(reduceMotion: false, reducingTo: .bubble, bubbleEdge: .trailing, verticalFraction: 0.3)
        XCTAssertEqual([trailing.scale, trailing.pivotX, trailing.pivotY], [CallWindowMotion.contractedScale, 0.85, 0.3])
        XCTAssertNotNil(trailing.form)
        let leading = CallShareCapsuleMotion.window(reduceMotion: false, reducingTo: .bubble, bubbleEdge: .leading, verticalFraction: 2)
        XCTAssertEqual([leading.scale, leading.pivotX, leading.pivotY], [CallWindowMotion.contractedScale, 0.15, 1])
    }

    func test_contraction_towardThePill_orUnderReduceMotion_keepsTheBannerMotion() {
        let band = CallShareCapsuleMotion.window(reduceMotion: false, reducingTo: .pip, bubbleEdge: .trailing, verticalFraction: 0.3)
        let banner = CallShareCapsuleMotion.window(reduceMotion: false, capsuleLive: true)
        XCTAssertEqual([band.scale, band.pivotX, band.pivotY], [banner.scale, banner.pivotX, banner.pivotY])
        XCTAssertNotNil(band.form, "#24303 — l'écran devient le bandeau, cadre compris")
        XCTAssertEqual(
            CallShareCapsuleMotion.window(reduceMotion: true, reducingTo: .bubble, bubbleEdge: .trailing, verticalFraction: 0.3),
            CallShareCapsuleMotion.window(reduceMotion: true, capsuleLive: true)
        )
    }

    func test_pillDragAxis_downwardIsAPull_sidewaysIsASwipe() {
        XCTAssertEqual(CallPillDragAxis.of(CGSize(width: 4, height: 20)), .pull)
        XCTAssertEqual(CallPillDragAxis.of(CGSize(width: 40, height: 10)), .swipe)
        XCTAssertEqual(CallPillDragAxis.of(CGSize(width: 0, height: -20)), .swipe, "vers le haut, rien à tirer")
    }
}
