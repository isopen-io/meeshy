import XCTest
import SwiftUI
@testable import Meeshy

/// **#24303 — une forme d'appel devient la suivante sous les yeux.** Décrocher en tirant la bannière, réduire par
/// (v), rouvrir depuis la vignette ou le bandeau : le cadre, le rayon et le contenu passent ENSEMBLE d'une forme à
/// l'autre, sur une seule progression, sans glissement d'un bloc ni saut de fin.
@MainActor
final class CallFormMorphTests: XCTestCase {
    private let screen = CGSize(width: 400, height: 800)

    private func vignette() -> CallForm {
        CallForm(rect: CGRect(x: 290, y: 200, width: 90, height: 160), cornerRadius: 20, container: screen)
    }

    // MARK: - Le cadre et le rayon suivent la même progression

    func test_frame_runsFromTheWholeScreenToTheForm() {
        XCTAssertEqual(CallFormMorph.frame(of: vignette(), progress: 0), CGRect(origin: .zero, size: screen))
        XCTAssertEqual(CallFormMorph.frame(of: vignette(), progress: 1), vignette().rect)
        XCTAssertEqual(CallFormMorph.frame(of: vignette(), progress: 0.5), CGRect(x: 145, y: 100, width: 245, height: 480))
    }

    func test_frame_neverOvershootsEitherEnd_soTheSpringEndsWithoutABounce() {
        XCTAssertEqual(CallFormMorph.frame(of: vignette(), progress: -0.08), CGRect(origin: .zero, size: screen))
        XCTAssertEqual(CallFormMorph.frame(of: vignette(), progress: 1.1), vignette().rect)
    }

    func test_cornerRadius_straightensSmoothlyToTheSquareScreen() {
        XCTAssertEqual(CallFormMorph.cornerRadius(of: vignette(), progress: 0), 0)
        XCTAssertEqual(CallFormMorph.cornerRadius(of: vignette(), progress: 1), 20)
        XCTAssertEqual(CallFormMorph.cornerRadius(of: vignette(), progress: 0.25), 5)
    }

    // MARK: - Le contenu remplit la forme, centré sur elle

    func test_contentScale_fillsTheFrameWithoutLetterboxing() {
        XCTAssertEqual(CallFormMorph.contentScale(container: screen, frame: CGRect(x: 0, y: 0, width: 100, height: 400)), 0.5)
        XCTAssertEqual(CallFormMorph.contentScale(container: screen, frame: CGRect(origin: .zero, size: screen)), 1)
    }

    func test_shape_ofAForm_scalesFromTheCentreThenMovesTheContentOntoTheForm() {
        let motion = CallWindowMotion(scale: 1, pivotX: 0.5, pivotY: 0.5, form: vignette())
        let shape = CallFormMorph.shape(of: motion, progress: 1)
        XCTAssertEqual(shape.anchor, .center)
        XCTAssertEqual(shape.scale, 0.225, accuracy: 0.0001)
        XCTAssertEqual(shape.offset, CGSize(width: 135, height: -120))
        XCTAssertEqual(shape.clip, vignette().rect)
        XCTAssertEqual(shape.cornerRadius, 20)
        XCTAssertEqual(shape.opacity, 1, "la forme est le contenu : rien ne s'efface pendant le passage")
    }

    func test_shape_withoutAForm_keepsTheContractionTowardsItsPivot() {
        let motion = CallWindowMotion(scale: 0.1, pivotX: 0.5, pivotY: 0)
        let shape = CallFormMorph.shape(of: motion, progress: 1)
        XCTAssertEqual(shape.scale, 0.1, accuracy: 0.0001)
        XCTAssertEqual(shape.anchor, UnitPoint(x: 0.5, y: 0))
        XCTAssertNil(shape.clip)
        XCTAssertEqual(shape.offset, .zero)
    }

    // MARK: - Les formes d'arrivée sont celles que l'écran montrera

    func test_bubbleForm_isTheVignetteWhereItWillFloat() {
        let size = CallBubbleGestureResolver.size(for: .small)
        let form = CallFormMorph.bubbleForm(container: screen, safeTop: 50, safeBottom: 30, edge: .trailing, verticalFraction: 0.5, size: size)
        let center = CallBubbleGestureResolver.center(container: screen, safeTop: 50, safeBottom: 30, edge: .trailing, verticalFraction: 0.5, size: size)
        XCTAssertEqual(form.rect.midX, center.x)
        XCTAssertEqual(form.rect.midY, center.y)
        XCTAssertEqual(form.rect.size, size)
        XCTAssertEqual(form.cornerRadius, CallBubbleGestureResolver.rectangleCornerRadius)
        XCTAssertEqual(form.rect.maxX, screen.width - CallBubbleGestureResolver.bubbleEdgeMargin)
    }

    func test_pillForm_isTheBandUnderTheTopInset() {
        let form = CallFormMorph.pillForm(container: screen, top: 59, height: 64)
        XCTAssertEqual(form.rect, CGRect(x: 0, y: 59, width: 400, height: 64))
        XCTAssertEqual(form.cornerRadius, 0)
    }

    func test_reducing_videoContractsIntoTheVignetteForm_audioIntoTheBand() {
        let video = CallShareCapsuleMotion.window(reduceMotion: false, reducingTo: .bubble, bubbleEdge: .leading, verticalFraction: 0.3,
                                                  container: screen, safeTop: 50, safeBottom: 30)
        XCTAssertEqual(video.form?.cornerRadius, CallBubbleGestureResolver.rectangleCornerRadius)
        XCTAssertEqual(video.form?.rect.minX, CallBubbleGestureResolver.bubbleEdgeMargin)
        let audio = CallShareCapsuleMotion.window(reduceMotion: false, reducingTo: .pip, bubbleEdge: .leading, verticalFraction: 0.3,
                                                  container: screen, safeTop: 50, safeBottom: 30)
        XCTAssertEqual(audio.form?.rect.minY, 50)
        XCTAssertEqual(audio.form?.rect.width, screen.width)
    }

    func test_reducing_underReduceMotion_hasNoFormToTravel() {
        let motion = CallShareCapsuleMotion.window(reduceMotion: true, reducingTo: .bubble, bubbleEdge: .leading, verticalFraction: 0.3,
                                                   container: screen, safeTop: 50, safeBottom: 30)
        XCTAssertNil(motion.form)
    }

    // MARK: - La fenêtre d'appel prend le relais de la forme sans fondu

    func test_windowFade_handingOffFromAForm_isInstant_soNothingFlashesBetweenTheTwoForms() {
        XCTAssertEqual(CallShareCapsuleMotion.windowFade(reduceMotion: false, appearing: true, fromForm: true), 0)
        XCTAssertGreaterThan(CallShareCapsuleMotion.windowFade(reduceMotion: false, appearing: true, fromForm: false), 0)
        XCTAssertGreaterThan(CallShareCapsuleMotion.windowFade(reduceMotion: true, appearing: true, fromForm: true), 0,
                             "Réduire les animations : le fondu court reste")
    }

    func test_morphEffect_appliesTheFormLawFrameByFrame() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Models/CallPipMorph.swift"))
        XCTAssertTrue(source.contains("CallFormMorph.shape(of:"), "l'écran d'appel applique la loi de forme")
        XCTAssertTrue(source.contains("Animatable"), "la progression s'interpole image par image")
    }
}
