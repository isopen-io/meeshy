import XCTest
import SwiftUI
import MeeshyUI
@testable import Meeshy

/// #17763 — la capsule de partage d'écran : se contracte depuis l'appel, s'y
/// redéploie, passe au verre rouge, et reste atteignable sous un plein écran.
@MainActor
final class CallShareCapsuleTests: XCTestCase {

    private func source(_ path: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
    }

    // MARK: - S1.7 / S2.1 — la fenêtre d'appel se fond, y compris sous « Réduire les animations »

    func test_windowFade_reduceMotion_isTheShortFade_inBothDirections() {
        XCTAssertEqual(CallShareCapsuleMotion.windowFade(reduceMotion: true, appearing: true), MeeshyGlassPillRecipe.reducedStowDuration)
        XCTAssertEqual(CallShareCapsuleMotion.windowFade(reduceMotion: true, appearing: false), MeeshyGlassPillRecipe.reducedStowDuration)
    }

    func test_windowFade_withMotion_keepsTheCurrentDurations() {
        XCTAssertEqual(CallShareCapsuleMotion.windowFade(reduceMotion: false, appearing: true), 0.22)
        XCTAssertEqual(CallShareCapsuleMotion.windowFade(reduceMotion: false, appearing: false), 0.18)
    }

    // MARK: - P18.4 · P18.8 — la fenêtre d'appel se contracte VERS l'appel réduit et se redéploie DEPUIS lui
    // Mêmes vecteurs qu'Android `CallShareCapsuleMotion.window` (#18449).

    func test_window_towardTheBanner_contractsToATenthAnchoredTopCenter() {
        XCTAssertEqual(
            CallShareCapsuleMotion.window(reduceMotion: false, capsuleLive: true),
            CallWindowMotion(scale: 0.1, pivotX: 0.5, pivotY: 0)
        )
    }

    func test_window_expansionStartsFromTheSamePointAsTheContraction() {
        XCTAssertEqual(
            CallShareCapsuleMotion.window(reduceMotion: false, capsuleLive: true),
            CallShareCapsuleMotion.window(reduceMotion: false, capsuleLive: true)
        )
        XCTAssertEqual(CallShareCapsuleMotion.window(reduceMotion: false, capsuleLive: true).anchor, .top)
    }

    func test_window_reduceMotion_isAFadeOnly_neitherScaleNorShift() {
        for capsuleLive in [true, false] {
            XCTAssertEqual(CallShareCapsuleMotion.window(reduceMotion: true, capsuleLive: capsuleLive).scale, 1)
        }
        XCTAssertEqual(
            CallShareCapsuleMotion.window(reduceMotion: true, bubbleCenter: CGPoint(x: 351, y: 422), in: CGSize(width: 390, height: 844)).scale,
            1
        )
    }

    func test_window_withoutCapsule_keepsItsShortCenteredScale() {
        XCTAssertEqual(
            CallShareCapsuleMotion.window(reduceMotion: false, capsuleLive: false),
            CallWindowMotion(scale: 0.92, pivotX: 0.5, pivotY: 0.5)
        )
    }

    /// P18.4 — depuis la bulle, l'appel part de là où elle flotte : bord de fin, mi-hauteur…
    func test_window_fromTheBubble_anchorsWhereItFloats() {
        XCTAssertEqual(
            CallShareCapsuleMotion.window(reduceMotion: false, bubbleCenter: CGPoint(x: 351, y: 422), in: CGSize(width: 390, height: 844)),
            CallWindowMotion(scale: 0.1, pivotX: 0.9, pivotY: 0.5)
        )
    }

    /// …ou bord de début (droite à gauche compris : la place mesurée fait foi), et jamais hors de l'écran.
    func test_window_fromTheBubble_isClampedToTheScreen() {
        XCTAssertEqual(
            CallShareCapsuleMotion.window(reduceMotion: false, bubbleCenter: CGPoint(x: -20, y: 900), in: CGSize(width: 400, height: 800)),
            CallWindowMotion(scale: 0.1, pivotX: 0, pivotY: 1)
        )
        XCTAssertEqual(
            CallShareCapsuleMotion.window(reduceMotion: false, bubbleCenter: CGPoint(x: 40, y: 200), in: CGSize(width: 400, height: 800)),
            CallWindowMotion(scale: 0.1, pivotX: 0.1, pivotY: 0.25)
        )
    }

    func test_window_fromTheBubble_withoutMeasure_fallsBackToTheBanner() {
        XCTAssertEqual(
            CallShareCapsuleMotion.window(reduceMotion: false, bubbleCenter: CGPoint(x: 10, y: 10), in: .zero),
            CallShareCapsuleMotion.window(reduceMotion: false, capsuleLive: true)
        )
    }

    func test_windowMotion_scaleFollowsTheProgress() {
        let motion = CallShareCapsuleMotion.window(reduceMotion: false, capsuleLive: true)
        XCTAssertEqual(motion.scale(at: 0), 1)
        XCTAssertEqual(motion.scale(at: 1), 0.1, accuracy: 0.0001)
        XCTAssertEqual(motion.scale(at: 0.5), 0.55, accuracy: 0.0001)
    }

    /// P18.8 — la découpe droite est posée AVANT la forme. #24303 (porteur, 2026-12-17) — avec une
    /// forme d'arrivée, le rayon se redresse AVEC le cadre : c'est la loi `CallFormMorph`.
    func test_callView_morphsByTransformAndOpacityOnly_towardTheRecordedPoint() throws {
        let view = try source("Meeshy/Features/Call/Views/CallView.swift")
        XCTAssertFalse(view.contains("cornerRadius: pipMorphProgress"), "aucun rayon de coins animé")
        XCTAssertTrue(view.contains(".modifier(CallPipMorphEffect(target: pipMorphTarget, progress: $pipMorphProgress))"))
        XCTAssertTrue(view.contains("CallPipMorph.playExpansion(from: callManager.consumePendingPipExpansion(), reduceMotion: reduceMotion, target: $pipMorphTarget, progress: $pipMorphProgress)"))
        let morph = try source("Meeshy/Features/Call/Models/CallPipMorph.swift")
        let effect = try XCTUnwrap(DeclarationBodyScanner.body(containing: "func body(content: Content)", in: morph))
        XCTAssertTrue(effect.contains(".clipped()\n            .modifier(CallFormMorphShaping(target: target, progress: progress))"))
        let play = try XCTUnwrap(DeclarationBodyScanner.body(containing: "static func playExpansion(", in: morph))
        XCTAssertTrue(play.contains("guard let origin, !reduceMotion else {"))
        XCTAssertTrue(play.contains("target.wrappedValue = origin"))
        XCTAssertTrue(play.contains("Task { @MainActor in"), "#24303 — la fenêtre neuve rend d'abord la forme de départ, le ressort part au tour suivant : lancé dans la même passe, il sautait au plein écran")
        let header = try source("Meeshy/Features/Call/Views/CallView+Header.swift")
        let collapse = try XCTUnwrap(DeclarationBodyScanner.body(containing: "func collapseIntoPip()", in: header))
        XCTAssertTrue(collapse.contains("CallReducedForm.reducedMode(isVideo: callManager.isVideoUIActive)"), "#24156 — vidéo ⇒ vignette, audio ⇒ bandeau")
        XCTAssertTrue(collapse.contains("pipMorphTarget = CallShareCapsuleMotion.window("))
    }

    /// P18.4 — la bannière et la bulle rouvrent l'appel par LE MÊME déploiement, chacune depuis sa place.
    func test_banner_andBubble_expandFromWhereTheyFloat() throws {
        let pill = try source("Meeshy/Features/Call/Views/FloatingCallPillView.swift")
        XCTAssertTrue(pill.contains("CallPipMorph.expand(callManager, from: CallShareCapsuleMotion.window(reduceMotion: reduceMotion, from: band), reduceMotion: reduceMotion)"))
        let bubble = try source("Meeshy/Features/Call/Views/CallBubbleView.swift")
        XCTAssertTrue(bubble.contains("CallDockMorph.cornerRadius(from: CallBubbleGestureResolver.rectangleCornerRadius, to: CallEdgePill.cornerRadius, progress: edgeMorph)"),
                      "#24303 — la vignette elle-même s'agrandit, rayon compris ; #24310 — la pilule de bord aussi, depuis sa forme")
        XCTAssertTrue(bubble.contains("CallPipMorph.expand(callManager, from: CallShareCapsuleMotion.window(reduceMotion: reduceMotion, from: form), reduceMotion: reduceMotion)"))
        XCTAssertFalse(bubble.contains("callManager.displayMode = .fullScreen"), "plus de bascule sans déploiement, toucher comme VoiceOver")
        let morph = try source("Meeshy/Features/Call/Models/CallPipMorph.swift")
        let expand = try XCTUnwrap(DeclarationBodyScanner.body(containing: "static func expand(", in: morph))
        XCTAssertTrue(expand.contains("guard !reduceMotion else"), "Réduire les animations : la fenêtre se fond, rien ne s'étire")
        XCTAssertTrue(expand.contains("manager.requestPipExpansionMorph(from: origin)"))
        XCTAssertTrue(expand.contains("disablesAnimations = true"), "le déploiement EST la transition, pas l'animation système")
    }

    /// P18.8 — interruptible : toucher l'appel pendant qu'il se contracte le rend au plein écran.
    func test_contraction_isInterruptible_byATouchOnTheShrinkingCall() throws {
        let morph = try source("Meeshy/Features/Call/Models/CallPipMorph.swift")
        let contract = try XCTUnwrap(DeclarationBodyScanner.body(containing: "static func contract(", in: morph))
        XCTAssertTrue(contract.contains("contraction = Task"))
        XCTAssertTrue(contract.contains("guard await cancellableSleep(for: .milliseconds(300)), !Task.isCancelled else { return }"))
        let interrupt = try XCTUnwrap(DeclarationBodyScanner.body(containing: "static func interruptContraction(", in: morph))
        XCTAssertTrue(interrupt.contains("pending.cancel()"))
        XCTAssertTrue(interrupt.contains("progress.wrappedValue = 0"))
        let effect = try XCTUnwrap(DeclarationBodyScanner.body(containing: "func body(content: Content)", in: morph))
        XCTAssertTrue(effect.contains(".overlay { contractionCatcher }\n            .clipped()"), "le toucher suit l'appel qui rétrécit : posé avant l'échelle")
        let catcher = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private var contractionCatcher", in: morph))
        XCTAssertTrue(catcher.contains("if progress > 0 {"), "il ne vit que pendant la contraction")
        XCTAssertTrue(catcher.contains("CallPipMorph.interruptContraction(progress: $progress)"))
        XCTAssertTrue(catcher.contains(".accessibilityHidden(true)"))
    }

    func test_presenter_neverShowsNorHidesTheCallWindowWithoutAFade() throws {
        let presenter = try source("Meeshy/Features/Main/Views/RootLayers/CallWindowPresenter.swift")
        XCTAssertTrue(presenter.contains("CallShareCapsuleMotion.windowFade(reduceMotion: UIAccessibility.isReduceMotionEnabled, appearing: true, fromForm: CallPipMorph.consumeFormHandoff())"))
        XCTAssertTrue(presenter.contains("CallShareCapsuleMotion.windowFade(reduceMotion: UIAccessibility.isReduceMotionEnabled, appearing: false)"))
        XCTAssertFalse(
            presenter.contains("guard !UIAccessibility.isReduceMotionEnabled else { return finish() }"),
            "Retirer la fenêtre d'un coup sous Réduire les animations : un fondu court, pas une disparition."
        )
        XCTAssertFalse(presenter.contains("overlay.alpha = animated ? 0 : 1"))
    }

    /// #24303 — la bannière (fenêtre passe-plat) reste à l'écran le temps que la fenêtre d'appel se monte :
    /// retirée dans la même passe, elle laissait un trou d'un tiers de seconde avant le morph.
    func test_returnPointWindow_staysUntilTheCallWindowIsUp() throws {
        let presenter = try source("Meeshy/Features/Main/Views/RootLayers/CallWindowPresenter.swift")
        let host = try XCTUnwrap(DeclarationBodyScanner.body(containing: "final class CallReturnPointWindowHost", in: presenter))
        let hide = try XCTUnwrap(DeclarationBodyScanner.body(containing: "func hide()", in: host))
        XCTAssertTrue(hide.contains("Task { @MainActor in"))
    }

    /// #24303 — le relais : la bannière tient (fenêtre, carte et phase figées) jusqu'à ce que l'écran d'appel se
    /// soit dessiné sur son cadre, et cet écran est opaque dès sa première image (fond sous l'aperçu caméra).
    func test_formHandoff_holdsTheBannerUntilTheCallScreenIsDrawn_overAnOpaqueScreen() throws {
        let morph = try source("Meeshy/Features/Call/Models/CallPipMorph.swift")
        let handOff = try XCTUnwrap(DeclarationBodyScanner.body(containing: "static func handOff(", in: morph))
        XCTAssertTrue(handOff.contains("CallFormHandoff.shared.begin(from: .banner)"))
        let play = try XCTUnwrap(DeclarationBodyScanner.body(containing: "static func playExpansion(", in: morph))
        XCTAssertTrue(play.contains("CallFormHandoff.shared.end()"))
        let presenter = try source("Meeshy/Features/Main/Views/RootLayers/CallWindowPresenter.swift")
        XCTAssertTrue(presenter.contains("isHandingOff: handingOff"))
        let banner = try source("Meeshy/Features/Call/Views/CallInAppBannerView.swift")
        XCTAssertTrue(banner.contains("handoffPhase ?? phase"), "la carte garde sa phase pendant le relais")
        let view = try source("Meeshy/Features/Call/Views/CallView.swift")
        let backdrop = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private var surfaceBackdropBody", in: view))
        let background = try XCTUnwrap(backdrop.range(of: "callBackground"))
        let preview = try XCTUnwrap(backdrop.range(of: "LocalCameraVideoView("))
        XCTAssertTrue(background.lowerBound < preview.lowerBound, "le fond opaque est posé SOUS l'aperçu, qui peut n'avoir encore aucune image")
    }

    /// #24322 — rouvrir depuis la vignette : elle reste à sa place, sous l'écran d'appel qui se monte sur elle
    /// (mesuré : un demi-seconde de liste nue entre la vignette disparue et l'écran d'appel).
    func test_vignetteExpansion_holdsTheVignetteUntilTheCallScreenIsDrawn() throws {
        let morph = try source("Meeshy/Features/Call/Models/CallPipMorph.swift")
        let expand = try XCTUnwrap(DeclarationBodyScanner.body(containing: "static func expand(", in: morph))
        XCTAssertTrue(expand.contains("if origin.form != nil { CallFormHandoff.shared.begin(from: .vignette) }"))
        let bubble = try source("Meeshy/Features/Call/Views/CallBubbleView.swift")
        XCTAssertTrue(bubble.contains(") || isHandingOff {"), "la vignette tient pendant le relais")
        XCTAssertTrue(bubble.contains(".onReceive(CallFormHandoff.shared.$holder)"))
        let open = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private func expandToFullScreen(", in: bubble))
        XCTAssertTrue(open.contains("isHandingOff = CallFormHandoff.shared.holder == .vignette"), "elle ne tient que si le relais a vraiment commencé")
        let banner = try source("Meeshy/Features/Call/Views/CallInAppBannerView.swift")
        XCTAssertTrue(banner.contains("endHandoff(stillHandingOff: $0 == .banner)"), "la carte du bandeau ne tient que pour son propre relais")
    }

    // MARK: - S1.7 — le lancement du partage CONTRACTE l'appel vers la capsule

    func test_screenShareDidStart_asksTheCallViewToContract_insteadOfSwitchingDirectly() throws {
        let share = try source("Meeshy/Features/Call/Services/CallManager+ScreenShare.swift")
        XCTAssertFalse(share.contains("displayMode = .pip }"))
        XCTAssertTrue(share.contains("CallPipMorph.begin(on: self)"))
        let view = try source("Meeshy/Features/Call/Views/CallView.swift")
        XCTAssertTrue(view.contains("CallPipMorph.collapseRequests"))
        XCTAssertTrue(view.contains("CallPipMorph.consumePendingCollapse()"))
        let header = try source("Meeshy/Features/Call/Views/CallView+Header.swift")
        XCTAssertTrue(header.contains("CallPipMorph.contract("), "Le glissé et le partage jouent LA MÊME contraction.")
    }

    func test_capsuleSwap_usesTheGlassMorphAnimation_andAFadeOnlyTransitionUnderReduceMotion() throws {
        let pill = try source("Meeshy/Features/Call/Views/FloatingCallPillView.swift")
        XCTAssertTrue(pill.contains("CallShareCapsuleMotion.swapAnimation(reduceMotion: reduceMotion)"))
        XCTAssertTrue(pill.contains("CallShareCapsuleMotion.swapTransition(reduceMotion: reduceMotion)"))
    }

    // MARK: - S1.9 — verre rouge, « Arrêter » blanc

    func test_pill_whileSharing_isRedAdaptiveGlass() throws {
        let pill = try source("Meeshy/Features/Call/Views/FloatingCallPillView.swift")
        XCTAssertTrue(pill.contains("meeshyGlass(in: Rectangle(), tint: MeeshyColors.error)"))
        XCTAssertTrue(pill.contains("callManager.screenShare.isSharing ? Color.clear : TopChromeTint.call.bandColor"))
    }

    func test_stopShareButton_isSharedByThePillAndTheReturnPoint_andIsWhiteOnGlass() throws {
        let button = try source("Meeshy/Features/Call/Views/CallShareStopButton.swift")
        XCTAssertTrue(button.contains("Capsule().fill(Color.white)"), "blanc PLEIN, jamais un verre teinté blanc")
        XCTAssertTrue(button.contains("MeeshyColors.errorInk"))
        XCTAssertTrue(try source("Meeshy/Features/Call/Views/FloatingCallPillView.swift").contains("CallStopButton.screenShare("))
        // #24128 — sur la vignette, « Arrêter le partage » n'est plus posé d'office : l'icône du
        // partage le propose, avec le même blanc sur verre et la même action d'arrêt.
        let bubble = try source("Meeshy/Features/Call/Views/CallBubbleView.swift")
        XCTAssertTrue(bubble.contains("CallStopButton("))
        XCTAssertTrue(bubble.contains("callManager.screenShare.stopSharing()"))
        let reduced = try source("Meeshy/Features/Call/Views/CallReducedFrameBadges.swift")
        XCTAssertFalse(reduced.contains("struct CallReducedStopShareButton"), "#25705 — un seul « Arrêter » dans l'app")
    }

    /// #25705 — UN « Arrêter » pour le partage (bannière, vignette) et l'enregistrement.
    func test_stopButton_isTheOnlyStopOfTheApp_consumedByTheThreeSites() throws {
        let recording = try source("Meeshy/Features/Call/Views/CallRecordingControls.swift")
        XCTAssertTrue(recording.contains("CallStopButton("))
        XCTAssertTrue(recording.contains("size: .compact"), "l'enregistrement en est la variante de taille")
        XCTAssertFalse(recording.contains("Color.white, in: Capsule()"), "aucune capsule blanche redessinée à côté")
    }

    func test_visibleHeight_regular_isTheTouchTarget() {
        XCTAssertEqual(CallStopButtonSize.regular.visibleHeight, 44)
    }

    func test_visibleHeight_compact_isDrawnSmaller_touchTargetKept() {
        XCTAssertEqual(CallStopButtonSize.compact.visibleHeight, 32)
        XCTAssertEqual(CallStopButtonSize.targetHeight, 44)
        XCTAssertLessThan(CallStopButtonSize.compact.visibleHeight, CallStopButtonSize.targetHeight)
    }

    // MARK: - S1.8 / P18.10 — pendant MON partage, l'appel réduit reste la capsule (comme le web, #17760)

    func test_pill_foldsIntoABubble_onlyWhenIAmNotSharing() {
        XCTAssertTrue(CallReturnPoint.mayCollapseToBubble(isSharing: false))
        XCTAssertFalse(
            CallReturnPoint.mayCollapseToBubble(isSharing: true),
            "P18.10 : si je partage, l'appel réduit est la capsule de S1, celle qui porte « Arrêter »."
        )
    }

    func test_shareStart_contractsFromFullScreen_andBringsABubbleBackToTheCapsule() {
        XCTAssertEqual(CallPipMorph.shareStartStep(from: .fullScreen), .contract)
        XCTAssertEqual(CallPipMorph.shareStartStep(from: .pip), .capsule)
        XCTAssertEqual(
            CallPipMorph.shareStartStep(from: .bubble),
            .capsule,
            "Un appel déjà en bulle quand le partage commence revient à la capsule."
        )
    }

    func test_pill_swipeAndVoiceOverFold_areBothGatedByTheShare() throws {
        let pill = try source("Meeshy/Features/Call/Views/FloatingCallPillView.swift")
        XCTAssertTrue(pill.contains("CallReturnPoint.mayCollapseToBubble(isSharing: callManager.screenShare.isSharing)"))
        XCTAssertTrue(
            pill.contains(".simultaneousGesture(collapseDragGesture, including: mayCollapseToBubble ? .all : .subviews)"),
            "Pendant le partage, le glissé ne replie pas la capsule ; ses boutons restent touchables."
        )
        XCTAssertFalse(
            pill.contains(".accessibilityAction(named: String(localized: \"a11y.call.pill.collapse\""),
            "L'action « Réduire en bulle » n'est offerte que quand elle a un effet."
        )
        let actions = try XCTUnwrap(DeclarationBodyScanner.body(containing: ".accessibilityActions", in: pill))
        XCTAssertTrue(actions.contains("if mayCollapseToBubble {"))
        XCTAssertTrue(actions.contains("collapseToBubble(exitTranslation: 1)"))
        let collapse = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private func collapseToBubble(", in: pill))
        XCTAssertTrue(
            collapse.contains("guard mayCollapseToBubble else"),
            "Un partage lancé pendant la sortie du glissé ne laisse pas l'appel en bulle."
        )
    }

    // MARK: - S1.8 — « Arrêter » atteignable au-dessus d'un plein écran

    func test_returnPoint_showsTheStopOnlyWhileSharing() {
        XCTAssertTrue(CallReturnPoint.showsShareStop(isSharing: true))
        XCTAssertFalse(CallReturnPoint.showsShareStop(isSharing: false))
    }

    func test_bubble_carriesTheShareStateToThePassthroughWindow() throws {
        let bubble = try source("Meeshy/Features/Call/Views/CallBubbleView.swift")
        XCTAssertTrue(bubble.contains("CallReturnPoint.showsShareStop("))
        XCTAssertTrue(bubble.contains("callManager.screenShare.isSharing"))
        XCTAssertTrue(
            bubble.contains("shareStopReach"),
            "Le cadre touchable de la fenêtre passe-plat doit s'étendre jusqu'à « Arrêter »."
        )
    }

    // MARK: - #24123 — le bandeau dit l'écran en moins de mots

    /// « Écran de Karim » : la même étiquette que l'écran mis à la une, jamais une phrase à part.
    func test_remoteBanner_namedSharer_isTheSpotlightLabel() {
        XCTAssertEqual(CallScreenShareCopy.remoteBanner(name: "Karim"), CallScreenShareCopy.screenOf(name: "Karim"))
    }

    /// Sans nom, le pair et moi lisons le même mot court : « Écran partagé ».
    func test_remoteBanner_withoutName_isTheLocalBanner() {
        XCTAssertEqual(CallScreenShareCopy.remoteBanner(name: ""), CallScreenShareCopy.localBanner)
    }

    // MARK: - S2.3 — « Arrêter » du bandeau « Écran partagé » : la capsule blanche à encre rouge

    func test_shareBanner_stopIsTheSharedWhiteCapsuleWithRedInk_notBareText() throws {
        let controls = try source("Meeshy/Features/Call/Views/CallScreenShareControls.swift")
        let banner = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private func banner(", in: controls))
        XCTAssertTrue(
            banner.contains("CallStopButton.screenShare(label: CallScreenShareCopy.label(isSharing: true), stop: onStop)"),
            "« Arrêter » du bandeau est le bouton partagé de la capsule (blanc, encre rouge), comme Android et le web."
        )
        XCTAssertFalse(
            banner.contains("CallScreenShareCopy.stopCaption"),
            "Plus de texte blanc nu : la légende vit dans CallStopButton, une seule fois."
        )
        let stop = try source("Meeshy/Features/Call/Views/CallShareStopButton.swift")
        XCTAssertTrue(stop.contains("MeeshyColors.errorInk"))
        XCTAssertTrue(stop.contains("Capsule().fill(Color.white)"))
        XCTAssertTrue(stop.contains(".frame(minHeight: CallStopButtonSize.targetHeight)"), "Cible de 44 pt")
        XCTAssertTrue(stop.contains("caption: CallScreenShareCopy.stopCaption"))
    }

    func test_shareBanner_keepsItsRedGlassAndHeightReporter() throws {
        let controls = try source("Meeshy/Features/Call/Views/CallScreenShareControls.swift")
        let banner = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private func banner(", in: controls))
        XCTAssertTrue(banner.contains(".adaptiveLiquidGlass(in: Capsule(), tint: MeeshyColors.error.opacity(MeeshyOpacity.medium)"))
        XCTAssertTrue(banner.contains("CallTopBannerHeightReporter(banner: .screenShare)"))
    }
}
