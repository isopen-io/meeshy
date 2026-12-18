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

    /// #24365 — rien ne change tant que la vignette n'a pas touché le bord : elle y glisse en restant vignette.
    func test_dockProgress_staysZero_untilTheVignetteTouchesTheTop() {
        XCTAssertEqual(CallReducedForm.dockProgress(topEdge: 300), 0)
        XCTAssertEqual(CallReducedForm.dockProgress(topEdge: 20), 0)
        XCTAssertEqual(CallReducedForm.dockProgress(topEdge: 0), 0, "au contact, c'est encore la vignette")
    }

    /// #24365 — au contact, c'est la poussée qui continue (la sur-course du doigt) qui fait le morphe.
    func test_dockProgress_isTheForcedPushPastTheTop() {
        XCTAssertEqual(CallReducedForm.dockProgress(topEdge: -CallDockMorph.dockCourse / 2), 0.5, accuracy: 0.001)
        XCTAssertEqual(CallReducedForm.dockProgress(topEdge: -CallDockMorph.dockCourse), 1)
        XCTAssertEqual(CallReducedForm.dockProgress(topEdge: -200), 1)
        XCTAssertEqual(CallDockMorph.dockCourse, 48, "une poussée forcée nette, comme la pilule de bord")
    }

    // MARK: - #24309 — la vignette DEVIENT le bandeau sous le doigt

    private let vignette = CGRect(x: 280, y: 300, width: 96, height: 160)
    private let band = CGRect(x: 0, y: 59, width: 402, height: 64)

    func test_vignette_measuresThePushFromTheFinger_notFromItsElasticPosition() throws {
        let bubble = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallBubbleView.swift"))
        XCTAssertTrue(bubble.contains("CallReducedForm.dockProgress(topEdge: room + value.translation.height)"))
    }

    func test_dockMorph_frameFollowsTheFinger_beforeTheRelease() {
        let pushed = CallReducedForm.dockProgress(topEdge: -CallDockMorph.dockCourse * 0.4)
        XCTAssertGreaterThan(pushed, 0)
        XCTAssertLessThan(pushed, 1, "la forme suit la poussée ; le lâcher ne fait que finir")
    }

    func test_dockMorph_frame_isTheVignetteAtZero_theBandAtOne_andBetweenInTheMiddle() {
        XCTAssertEqual(CallDockMorph.frame(from: vignette, to: band, progress: 0), vignette)
        XCTAssertEqual(CallDockMorph.frame(from: vignette, to: band, progress: 1), band)
        XCTAssertEqual(CallDockMorph.frame(from: vignette, to: band, progress: -1), vignette, "bornée")
        XCTAssertEqual(CallDockMorph.frame(from: vignette, to: band, progress: 2), band, "bornée")
        let middle = CallDockMorph.frame(from: vignette, to: band, progress: 0.5)
        XCTAssertEqual(middle.minX, 140, accuracy: 0.001)
        XCTAssertEqual(middle.minY, 179.5, accuracy: 0.001)
        XCTAssertEqual(middle.width, 249, accuracy: 0.001)
        XCTAssertEqual(middle.height, 112, accuracy: 0.001, "elle s'aplatit continûment")
    }

    func test_dockMorph_cornerRadius_straightensFromTheVignetteToTheBand() {
        XCTAssertEqual(CallDockMorph.cornerRadius(from: 18, to: 0, progress: 0), 18)
        XCTAssertEqual(CallDockMorph.cornerRadius(from: 18, to: 0, progress: 0.5), 9)
        XCTAssertEqual(CallDockMorph.cornerRadius(from: 18, to: 0, progress: 1), 0)
    }

    func test_dockMorph_bandFace_appearsOnTheSecondHalf_andIsWholeAtTheBand() {
        XCTAssertEqual(CallDockMorph.bandFaceOpacity(progress: 0), 0)
        XCTAssertEqual(CallDockMorph.bandFaceOpacity(progress: 0.5), 0)
        XCTAssertEqual(CallDockMorph.bandFaceOpacity(progress: 0.75), 0.5, accuracy: 0.001)
        XCTAssertEqual(CallDockMorph.bandFaceOpacity(progress: 1), 1)
    }

    func test_dockMorph_vignetteFace_fadesOutBeforeTheBandFaceRises() {
        XCTAssertEqual(CallDockMorph.vignetteFaceOpacity(progress: 0), 1)
        XCTAssertEqual(CallDockMorph.vignetteFaceOpacity(progress: 0.25), 1)
        XCTAssertEqual(CallDockMorph.vignetteFaceOpacity(progress: 0.375), 0.5, accuracy: 0.001)
        XCTAssertEqual(CallDockMorph.vignetteFaceOpacity(progress: 0.5), 0)
        XCTAssertEqual(CallDockMorph.vignetteFaceOpacity(progress: 1), 0)
    }

    /// #24352 — un seul contenu lisible à chaque instant : jamais deux avatars empilés pendant le passage.
    func test_dockMorph_neverShowsBothFacesAboveHalf() {
        let overlapping = stride(from: CGFloat(0), through: 1, by: 0.01).filter {
            CallDockMorph.vignetteFaceOpacity(progress: $0) > 0.5 && CallDockMorph.bandFaceOpacity(progress: $0) > 0.5
        }
        XCTAssertTrue(overlapping.isEmpty, "le sortant s'efface avant que l'entrant monte : \(overlapping)")
        let doubled = stride(from: CGFloat(0), through: 1, by: 0.01).filter {
            CallDockMorph.vignetteFaceOpacity(progress: $0) > 0 && CallDockMorph.bandFaceOpacity(progress: $0) > 0
        }
        XCTAssertTrue(doubled.isEmpty, "aucune image où les deux visages se superposent : \(doubled)")
    }

    func test_pulledBand_givesWayAtOnce_whenItUndocks() throws {
        let pill = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/FloatingCallPillView.swift"))
        let release = try XCTUnwrap(pill.range(of: "private func endPull(").map { String(pill[$0.lowerBound...].prefix(900)) })
        XCTAssertTrue(release.contains("instant.disablesAnimations = true"), "le bandeau ne remonte pas en s'effaçant pendant que la vignette paraît")
    }

    func test_dockMorphFace_fadesTheVignetteFace_withTheLaw() throws {
        let face = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallDockMorphFace.swift"))
        XCTAssertTrue(face.contains(".opacity(CallDockMorph.vignetteFaceOpacity(progress: progress))"))
    }

    func test_pullProgress_isTheVignetteWhenThePullWouldUndock() {
        XCTAssertEqual(CallDockMorph.pullProgress(offset: 0), 0)
        let undocking = CallReducedForm.pillPullOffset(CallReducedForm.undockCourse)
        XCTAssertEqual(CallDockMorph.pullProgress(offset: undocking), 1, accuracy: 0.001, "au seuil du détachement, la forme est déjà la vignette")
        XCTAssertEqual(CallDockMorph.pullProgress(offset: undocking / 2), 0.5, accuracy: 0.001)
        XCTAssertEqual(CallDockMorph.pullProgress(offset: undocking * 3), 1)
    }

    /// #24309 — à 1, la face A le cadre du vrai bandeau, mesuré : le lâcher n'a plus rien à changer.
    func test_dockMorph_atOne_isTheMeasuredBand_notAGuess() {
        let measured = CGRect(x: 0, y: 62, width: 402, height: 71)
        let guess = CGRect(x: 0, y: 59, width: 402, height: 64)
        let target = CallDockMorph.band(measured: measured, fallback: guess)
        XCTAssertEqual(CallDockMorph.frame(from: vignette, to: target, progress: 1), measured)
        XCTAssertEqual(CallDockMorph.band(measured: nil, fallback: guess), guess, "avant toute mesure, la forme attendue")
        XCTAssertEqual(CallDockMorph.band(measured: .zero, fallback: guess), guess, "une mesure vide ne compte pas")
    }

    func test_dockMorph_face_carriesTheRealBandContent_andTheBandItsMeasure() throws {
        let face = try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallDockMorphFace.swift")
        XCTAssertTrue(face.contains("FloatingCallPillView(callManager: callManager, isFace: true)"), "avatar, nom · durée, micro, haut-parleur, raccrocher : le vrai contenu")
        let pill = try AppSourceGuard.unit("Meeshy/Features/Call/Views/FloatingCallPillView.swift")
        XCTAssertTrue(pill.contains("CallBandGeometry.shared.frame ="), "le bandeau publie son cadre réel")
        XCTAssertTrue(pill.contains(".offset(x: pillDragOffset)"), "tiré, le bandeau ne glisse plus lui-même : la face porte le mouvement depuis son cadre")
        XCTAssertFalse(pill.contains("y: pillPullOffset)"))
        let bubble = try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallBubbleView.swift")
        XCTAssertTrue(bubble.contains("CallDockMorph.band(measured: CallBandGeometry.shared.frame"))
    }

    func test_dockMorph_isDrawnOnTheForms_notByAScale() throws {
        let bubble = try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallBubbleView.swift")
        XCTAssertFalse(bubble.contains("0.35 * dockProgress"), "plus d'étirement par scaleEffect")
        XCTAssertTrue(bubble.contains("CallDockMorph.frame(from:"))
        XCTAssertTrue(bubble.contains("CallDockMorphFace("))
        let pill = try AppSourceGuard.unit("Meeshy/Features/Call/Views/FloatingCallPillView.swift")
        XCTAssertFalse(pill.contains("pillPullOffset / 900"), "plus d'étirement par scaleEffect")
        XCTAssertTrue(pill.contains("CallDockMorph.pullProgress(offset: pillPullOffset)"))
        XCTAssertTrue(pill.contains("CallDockMorphFace("))
    }

    func test_vignetteRelease_aForcedPushPastTheTop_docksIntoTheBand() {
        XCTAssertEqual(CallReducedForm.vignetteRelease(topEdge: -CallDockMorph.dockCourse, predictedTopEdge: -CallDockMorph.dockCourse), .dock)
        XCTAssertEqual(CallReducedForm.vignetteRelease(topEdge: 120, predictedTopEdge: -CallDockMorph.flickCourse), .dock, "un jet franc vers le haut suffit")
    }

    func test_vignetteRelease_touchingOrLightlyPushing_restsUnderTheTop() {
        XCTAssertEqual(CallReducedForm.vignetteRelease(topEdge: 200, predictedTopEdge: 180), .stay)
        XCTAssertEqual(CallReducedForm.vignetteRelease(topEdge: 0, predictedTopEdge: 0), .stay, "toucher le bord ne suffit pas")
        XCTAssertEqual(CallReducedForm.vignetteRelease(topEdge: -20, predictedTopEdge: -60), .stay, "une poussée légère se relâche")
    }

    func test_vignetteOffset_pastTheTopEdge_resistsElastically() {
        XCTAssertEqual(CallReducedForm.elasticVerticalTranslation(-50, room: 100), -50, "avant le bord, le doigt mène")
        let past = CallReducedForm.elasticVerticalTranslation(-200, room: 100)
        XCTAssertLessThan(past, -100, "au-delà du bord, la vignette continue un peu")
        XCTAssertGreaterThan(past, -160, "mais résiste")
    }

    // MARK: - Le bandeau tiré vers le bas

    func test_pillPull_followsTheFingerWithAStrongResistance() {
        XCTAssertEqual(CallReducedForm.pillPullOffset(-30), 0, "vers le haut, rien")
        let pulled = CallReducedForm.pillPullOffset(100)
        XCTAssertGreaterThan(pulled, 20)
        XCTAssertLessThan(pulled, 40, "#24365 — la barre résiste fort")
    }

    /// #24365 — il faut tirer avec force : un détachement nettement plus loin qu'avant (90 pt), ou un jet franc.
    func test_pillPull_onlyAForcedPullOrAFlick_undocksIntoTheVignette() {
        XCTAssertGreaterThanOrEqual(CallReducedForm.undockCourse, 150)
        XCTAssertEqual(CallReducedForm.pillRelease(translation: CallReducedForm.undockCourse + 1, predicted: 0), .undock)
        XCTAssertEqual(CallReducedForm.pillRelease(translation: 20, predicted: CallReducedForm.undockCourse * 2), .undock)
        XCTAssertEqual(CallReducedForm.pillRelease(translation: 90, predicted: 120), .settle, "le tirage d'hier ne suffit plus")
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

    // MARK: - #24389 La fin d'un appel réduit

    private func shown(_ edge: BubbleHorizontalEdge = .leading, at fraction: CGFloat = 0.4, call: String = "c1") -> CallReducedSnapshot {
        CallReducedSnapshot(callId: call, isShowing: true, edge: edge, verticalFraction: fraction)
    }

    private let vanished = CallReducedSnapshot(callId: "c1", isShowing: false, edge: .trailing, verticalFraction: 0.08)

    /// La fenêtre de la vignette reste montée pendant la fin : la retirer à `.ended` effaçait la vignette d'une image.
    func test_returnPointWindow_staysWhileAReducedCallSaysItEnded() {
        XCTAssertTrue(CallReturnPoint.isWindowNeeded(callState: .ended(reason: .remote), displayMode: .bubble))
        XCTAssertTrue(CallReturnPoint.isWindowNeeded(callState: .ended(reason: .remote), displayMode: .pip))
        XCTAssertFalse(CallReturnPoint.isWindowNeeded(callState: .ended(reason: .remote), displayMode: .fullScreen),
                       "en plein écran, c'est la carte de fin qui le dit")
        XCTAssertFalse(CallReturnPoint.isWindowNeeded(callState: .idle, displayMode: .bubble))
    }

    /// La vignette qu'on voyait quand l'autre a raccroché passe par l'état de fin, à la place où elle était —
    /// la remise à zéro de sa position (`resetPerCallState`) ne la déplace pas pendant qu'elle dit la fin.
    func test_farewell_beginsWhenTheShownVignetteIsHungUp_whereItWas() {
        XCTAssertEqual(CallReducedEnding.farewell(from: shown(), to: vanished, callState: .ended(reason: .remote)), shown())
    }

    /// Rien ne part d'une vignette qu'on ne voyait pas, ni d'une vignette qui se tait alors que l'appel continue.
    func test_farewell_needsAShownVignetteAndAnEndedCall() {
        XCTAssertNil(CallReducedEnding.farewell(from: vanished, to: vanished, callState: .ended(reason: .remote)))
        XCTAssertNil(CallReducedEnding.farewell(from: shown(), to: vanished, callState: .connected))
        XCTAssertNil(CallReducedEnding.farewell(from: shown(), to: shown(), callState: .ended(reason: .remote)))
        XCTAssertNil(CallReducedEnding.farewell(from: shown(call: "c0"), to: vanished, callState: .ended(reason: .remote)),
                     "la vignette d'un appel précédent ne dit pas la fin de celui-ci")
    }

    /// Elle dit la fin, puis se résorbe, le tout pendant que l'appel reste `.ended` : jamais un retrait sec au `.idle`.
    func test_farewell_saysTheEndThenLeaves_withinTheEndedHold() {
        for reduce in [false, true] {
            XCTAssertGreaterThan(CallReducedEnding.holdSeconds, 0.5, "le temps de lire « Appel terminé »")
            XCTAssertGreaterThan(CallReducedEnding.exitSeconds(reduce: reduce), 0, "une sortie animée, jamais une image")
            XCTAssertLessThan(CallReducedEnding.holdSeconds + CallReducedEnding.exitSeconds(reduce: reduce),
                              QualityThresholds.callEndSettleSeconds)
        }
    }

    /// La sortie rétrécit la vignette vers son ancre (le bord où elle est posée) en s'effaçant ; sous
    /// « Réduire les animations », un fondu seul.
    func test_farewellExit_shrinksTowardItsAnchor_orOnlyFadesWhenReduced() {
        let trailing = CallReducedEnding.exit(edge: .trailing, reduce: false)
        XCTAssertLessThan(trailing.scale, 1)
        XCTAssertEqual(trailing.opacity, 0)
        XCTAssertEqual(trailing.anchor, .trailing)
        XCTAssertEqual(CallReducedEnding.exit(edge: .leading, reduce: false).anchor, .leading)
        let reduced = CallReducedEnding.exit(edge: .trailing, reduce: true)
        XCTAssertEqual(reduced.scale, 1)
        XCTAssertEqual(reduced.opacity, 0)
    }

    /// Le même vocabulaire que la carte de fin du plein écran ; un échec, trop long pour la vignette, s'y dit « terminé ».
    func test_farewellTitle_isTheFullScreenEndCopy() {
        XCTAssertEqual(CallReducedEnding.title(for: .ended(reason: .remote)), CallEndedCopy.text(.remote))
        XCTAssertEqual(CallReducedEnding.title(for: .ended(reason: .local)), CallEndedCopy.text(.local))
        XCTAssertEqual(CallReducedEnding.title(for: .ended(reason: .failed("ice"))), CallEndedCopy.text(.remote))
        XCTAssertNil(CallReducedEnding.title(for: .connected))
    }

    // MARK: - #24388 Décrocher par le bouton vert : la bannière DEVIENT la vignette

    private let bannerCard = CGRect(x: 8, y: 54, width: 386, height: 150)
    private let screen = CGSize(width: 402, height: 874)

    /// Décroché en vidéo, la bannière laisse son cadre et son rayon à la vignette qui va paraître, pour cet appel-là.
    func test_bannerAnswer_handsTheCardFormToTheVignette_forThisCall() throws {
        let arrival = try XCTUnwrap(CallBannerAnswerMorph.arrival(
            callId: "c1", bannerFrame: bannerCard, cornerRadius: CallInAppBannerMetrics.cornerRadius,
            container: screen, answersInVideo: true, reduceMotion: false
        ))
        XCTAssertEqual(arrival.callId, "c1")
        XCTAssertEqual(arrival.form, CallForm(rect: bannerCard, cornerRadius: CallInAppBannerMetrics.cornerRadius, container: screen))
    }

    /// Rien à relayer : un décroché audio (le bandeau suit), un cadre jamais mesuré, ou « Réduire les animations »,
    /// où la bannière s'efface et la vignette paraît en fondu.
    func test_bannerAnswer_handsNothing_inAudio_withoutAMeasure_orWhenMotionIsReduced() {
        XCTAssertNil(CallBannerAnswerMorph.arrival(callId: "c1", bannerFrame: bannerCard, cornerRadius: 28, container: screen,
                                                   answersInVideo: false, reduceMotion: false))
        XCTAssertNil(CallBannerAnswerMorph.arrival(callId: "c1", bannerFrame: .zero, cornerRadius: 28, container: screen,
                                                   answersInVideo: true, reduceMotion: false))
        XCTAssertNil(CallBannerAnswerMorph.arrival(callId: "c1", bannerFrame: bannerCard, cornerRadius: 28, container: screen,
                                                   answersInVideo: true, reduceMotion: true))
    }

    /// Un relais laissé par un décroché qui n'a pas abouti ne fait pas partir la vignette d'un AUTRE appel de là.
    func test_bannerArrival_servesOnlyTheCallItWasPostedFor() {
        let arrival = CallBannerArrival(callId: "c1", form: CallForm(rect: bannerCard, cornerRadius: 28, container: screen))
        XCTAssertEqual(CallBannerAnswerMorph.accepts(arrival, currentCallId: "c1"), arrival)
        XCTAssertNil(CallBannerAnswerMorph.accepts(arrival, currentCallId: "c2"))
        XCTAssertNil(CallBannerAnswerMorph.accepts(nil, currentCallId: "c1"))
    }

    /// 1 = le cadre de la bannière, 0 = la vignette : la même forme passe de l'une à l'autre, sans saut aux bouts.
    func test_bannerMorph_frame_isTheBannerAtOne_theVignetteAtZero_andBetweenInTheMiddle() {
        XCTAssertEqual(CallBannerAnswerMorph.frame(vignette: vignette, banner: bannerCard, progress: 1), bannerCard)
        XCTAssertEqual(CallBannerAnswerMorph.frame(vignette: vignette, banner: bannerCard, progress: 0), vignette)
        let middle = CallBannerAnswerMorph.frame(vignette: vignette, banner: bannerCard, progress: 0.5)
        XCTAssertEqual(middle.width, (vignette.width + bannerCard.width) / 2, accuracy: 0.001)
        XCTAssertEqual(middle.minY, (vignette.minY + bannerCard.minY) / 2, accuracy: 0.001)
        XCTAssertEqual(CallBannerAnswerMorph.frame(vignette: vignette, banner: bannerCard, progress: 1.4), bannerCard, "jamais au-delà")
    }

    func test_bannerMorph_cornerRadius_goesFromTheCardToTheVignette() {
        XCTAssertEqual(CallBannerAnswerMorph.cornerRadius(vignette: 18, banner: 28, progress: 1), 28)
        XCTAssertEqual(CallBannerAnswerMorph.cornerRadius(vignette: 18, banner: 28, progress: 0), 18)
        XCTAssertEqual(CallBannerAnswerMorph.cornerRadius(vignette: 18, banner: 28, progress: 0.5), 23, accuracy: 0.001)
    }

    /// Le verre de la bannière se fond à mesure que la forme devient la vignette : plein au départ, nul à l'arrivée.
    func test_bannerMorph_glassFadesAsTheFormBecomesTheVignette() {
        XCTAssertEqual(CallBannerAnswerMorph.veilOpacity(progress: 1), 1)
        XCTAssertEqual(CallBannerAnswerMorph.veilOpacity(progress: 0.25), 0.25, accuracy: 0.001)
        XCTAssertEqual(CallBannerAnswerMorph.veilOpacity(progress: 0), 0)
        XCTAssertEqual(CallBannerAnswerMorph.veilOpacity(progress: -1), 0)
    }

    /// La bannière qui relaie ne glisse ni ne s'efface : la vignette prend sa place dans la même image. Sans relais,
    /// elle remonte ; sous « Réduire les animations », elle s'efface.
    func test_bannerExit_isInstant_whenTheVignetteTakesOver() {
        XCTAssertEqual(CallBannerAnswerMorph.bannerExit(handingOff: true, reduceMotion: false), .handOff)
        XCTAssertEqual(CallBannerAnswerMorph.bannerExit(handingOff: false, reduceMotion: false), .slide)
        XCTAssertEqual(CallBannerAnswerMorph.bannerExit(handingOff: false, reduceMotion: true), .fade)
        XCTAssertEqual(CallBannerAnswerMorph.bannerExit(handingOff: true, reduceMotion: true), .fade)
    }

    /// Le morphe est porté par le jeton `.morph` du kit, animé et bref ; réduit, un fondu.
    func test_bannerMorph_usesTheKitMorphToken() {
        XCTAssertEqual(CallBannerAnswerMorph.motion, .morph)
        XCTAssertGreaterThan(CallBannerAnswerMorph.seconds(reduce: false), 0)
        XCTAssertLessThan(CallBannerAnswerMorph.seconds(reduce: false), 1, "sans attente")
    }

    /// Le relais se pose au décroché et se retire quand la vignette l'a joué.
    func test_bannerAnswerHandoff_postsThenClears() {
        let handoff = CallBannerAnswerHandoff()
        let arrival = CallBannerArrival(callId: "c1", form: CallForm(rect: bannerCard, cornerRadius: 28, container: screen))
        handoff.post(arrival)
        XCTAssertEqual(handoff.arrival, arrival)
        handoff.clear()
        XCTAssertNil(handoff.arrival)
    }

    /// Sous la vidéo de l'autre, son avatar : tant que la première image n'est pas arrivée, la vignette montre quelqu'un,
    /// jamais un cadre vide où seule ma caméra flotte.
    func test_participantVisual_keepsTheAvatarUnderTheVideo_untilItsFirstImage() {
        XCTAssertEqual(CallParticipantLayers.resolve(showsRemoteVideo: true), [.avatar, .video])
        XCTAssertEqual(CallParticipantLayers.resolve(showsRemoteVideo: false), [.avatar])
    }

    /// Mesuré le 2026-12-18 : une transition de retrait `.identity` laissait la carte deux images PAR-DESSUS la forme
    /// qui en part, puis la faisait remonter en s'effaçant. La carte qui relaie reste montée, mais ne se voit plus dès
    /// l'image où la vignette paraît ; elle se démonte ensuite, déjà invisible.
    func test_bannerCard_staysMountedButInvisible_theFrameTheVignetteTakesOver() {
        XCTAssertTrue(CallBannerAnswerMorph.keepsCard(isShowing: true, handingOff: false))
        XCTAssertTrue(CallBannerAnswerMorph.keepsCard(isShowing: false, handingOff: true), "montée pendant le relais")
        XCTAssertFalse(CallBannerAnswerMorph.keepsCard(isShowing: false, handingOff: false))
        XCTAssertEqual(CallBannerAnswerMorph.cardOpacity(isShowing: true), 1)
        XCTAssertEqual(CallBannerAnswerMorph.cardOpacity(isShowing: false), 0, "invisible dès que la vignette paraît")
    }

    func test_bannerAnswer_wiresTheMorph_bannerSide_andVignetteSide() throws {
        let banner = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallInAppBannerView.swift"))
        XCTAssertTrue(banner.contains("CallBannerAnswerMorph.arrival("), "le bouton vert remet le cadre de la carte")
        XCTAssertTrue(banner.contains("CallBannerAnswerMorph.bannerExit("))
        XCTAssertTrue(banner.contains("CallBannerAnswerMorph.keepsCard(isShowing: isShowing, handingOff: isHandingToVignette)"))
        XCTAssertTrue(banner.contains(".opacity(CallBannerAnswerMorph.cardOpacity(isShowing: isShowing))\n                    .animation(nil, value: isShowing)"),
                      "la carte disparaît dans l'image même, sans fondu")
        let bubble = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallBubbleView.swift"))
        XCTAssertTrue(bubble.contains("CallBannerAnswerMorph.frame("), "la vignette part du cadre de la bannière")
        XCTAssertTrue(bubble.contains("CallBannerAnswerMorph.accepts("))
        let visual = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallParticipantVisual.swift"))
        XCTAssertTrue(visual.contains("CallParticipantLayers.resolve("))
    }
}
