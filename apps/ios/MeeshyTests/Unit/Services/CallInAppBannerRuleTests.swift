import XCTest
@testable import Meeshy

/// **Au premier plan, un appel paraît dans une grande bannière, pas en plein écran** (#23183,
/// demande du porteur du 2026-12-10). Elle porte ses contrôles et se range d'un glissé vers le
/// bas sans couper l'appel ; en arrière-plan, CallKit garde la main.
@MainActor
final class CallInAppBannerRuleTests: XCTestCase {

    // MARK: - Un appel entrant au premier plan paraît en bannière

    func test_incomingRingingMode_appActive_returnsBanner() {
        XCTAssertEqual(CallInAppBannerRule.incomingRingingMode(appIsActive: true), .banner)
    }

    func test_incomingRingingMode_appNotActive_keepsFullScreenForCallKitReturn() {
        XCTAssertEqual(CallInAppBannerRule.incomingRingingMode(appIsActive: false), .fullScreen)
    }

    func test_fullScreenWindow_bannerMode_staysHidden() {
        XCTAssertFalse(CallWindowPresentation.isVisible(callState: .ringing(isOutgoing: false), displayMode: .banner))
        XCTAssertFalse(CallWindowPresentation.isVisible(callState: .connected, displayMode: .banner))
    }

    func test_reducedPresence_bannerMode_showsNeitherPillNorBubble() {
        let presence = CallReducedPresence.resolve(
            displayMode: .banner, isActive: true, isSystemPiPActive: false,
            isInCallConversation: false, isVideo: true
        )
        XCTAssertEqual(presence, .none)
    }

    func test_isShowing_bannerModeAndLiveCall_returnsTrue() {
        XCTAssertTrue(CallInAppBannerRule.isShowing(displayMode: .banner, callState: .ringing(isOutgoing: false), isSystemPiPActive: false))
        XCTAssertTrue(CallInAppBannerRule.isShowing(displayMode: .banner, callState: .connected, isSystemPiPActive: false))
    }

    func test_isShowing_otherModesEndedOrSystemPiP_returnsFalse() {
        XCTAssertFalse(CallInAppBannerRule.isShowing(displayMode: .pip, callState: .connected, isSystemPiPActive: false))
        XCTAssertFalse(CallInAppBannerRule.isShowing(displayMode: .fullScreen, callState: .connected, isSystemPiPActive: false))
        XCTAssertFalse(CallInAppBannerRule.isShowing(displayMode: .banner, callState: .ended(reason: .local), isSystemPiPActive: false))
        XCTAssertFalse(CallInAppBannerRule.isShowing(displayMode: .banner, callState: .connected, isSystemPiPActive: true))
    }

    /// #24303 — décroché en tirant, la carte reste sous l'écran d'appel le temps qu'il se monte sur elle.
    func test_isShowing_fullScreenWhileHandingOff_keepsTheCard() {
        XCTAssertTrue(CallInAppBannerRule.isShowing(displayMode: .fullScreen, callState: .connecting, isSystemPiPActive: false, isHandingOff: true))
        XCTAssertFalse(CallInAppBannerRule.isShowing(displayMode: .fullScreen, callState: .connecting, isSystemPiPActive: false, isHandingOff: false))
        XCTAssertFalse(CallInAppBannerRule.isShowing(displayMode: .pip, callState: .connected, isSystemPiPActive: false, isHandingOff: true))
        XCTAssertFalse(CallInAppBannerRule.isShowing(displayMode: .fullScreen, callState: .ended(reason: .local), isSystemPiPActive: false, isHandingOff: true))
    }

    func test_returnPointWindow_bannerMode_isNeeded() {
        XCTAssertTrue(CallReturnPoint.isWindowNeeded(callState: .ringing(isOutgoing: false), displayMode: .banner))
    }

    // MARK: - Phase et contrôles

    func test_phase_incomingRinging_isIncoming_otherLiveStatesAreLive() {
        XCTAssertEqual(CallInAppBannerRule.phase(of: .ringing(isOutgoing: false)), .incoming)
        XCTAssertEqual(CallInAppBannerRule.phase(of: .ringing(isOutgoing: true)), .live)
        XCTAssertEqual(CallInAppBannerRule.phase(of: .connecting), .live)
        XCTAssertEqual(CallInAppBannerRule.phase(of: .connected), .live)
        XCTAssertNil(CallInAppBannerRule.phase(of: .idle))
        XCTAssertNil(CallInAppBannerRule.phase(of: .ended(reason: .local)))
    }

    func test_controls_incomingVideo_offersMicCameraFilterMessageDeclineAnswer() {
        XCTAssertEqual(
            CallInAppBannerRule.controls(phase: .incoming, isVideo: true),
            [.microphone, .camera, .filter, .message, .decline, .answer]
        )
    }

    /// #24156 — le filtre AUDIO se règle avant de décrocher, même pour un appel vocal.
    func test_controls_incomingAudio_offersTheFilterButNoCamera() {
        XCTAssertEqual(
            CallInAppBannerRule.controls(phase: .incoming, isVideo: false),
            [.microphone, .filter, .message, .decline, .answer]
        )
    }

    func test_filterTray_audio_offersTheVoiceOnly() {
        XCTAssertEqual(CallInAppBannerRule.filterTray(isVideo: false), [.voiceIsolation])
    }

    func test_filterTray_video_offersTheVoiceThenEveryLook() {
        XCTAssertEqual(
            CallInAppBannerRule.filterTray(isVideo: true),
            [.voiceIsolation] + CallInAppBannerActions.filterChoices.map(CallInAppBannerFilterEntry.look)
        )
    }

    func test_controls_liveVideo_offersMicCameraFilterFullScreenHangUp() {
        XCTAssertEqual(
            CallInAppBannerRule.controls(phase: .live, isVideo: true),
            [.microphone, .camera, .filter, .fullScreen, .hangUp]
        )
    }

    func test_controls_liveAudio_offersMicCameraFullScreenHangUp() {
        XCTAssertEqual(
            CallInAppBannerRule.controls(phase: .live, isVideo: false),
            [.microphone, .camera, .fullScreen, .hangUp]
        )
    }

    // MARK: - #24156 — la poignée tirée vers le bas DÉCROCHE en plein écran ; vers le haut, range

    // Retour porteur du 2026-12-16 : vers le bas, l'élastique est PRONONCÉ et n'ouvre que sur un
    // tirage long ou un lancer fort ; vers le haut, un petit jet suffit à ranger l'appel.

    func test_dragOutcome_longPullDown_opensFullScreen() {
        XCTAssertEqual(CallInAppBannerRule.dragOutcome(translation: 220, predictedTranslation: 230), .open)
    }

    func test_dragOutcome_strongFlickDown_opensFullScreen() {
        XCTAssertEqual(CallInAppBannerRule.dragOutcome(translation: 60, predictedTranslation: 420), .open)
    }

    func test_dragOutcome_mediumPullDown_settlesBack() {
        XCTAssertEqual(CallInAppBannerRule.dragOutcome(translation: 120, predictedTranslation: 160), .settle)
    }

    func test_dragOutcome_softFlickDown_settlesBack() {
        XCTAssertEqual(CallInAppBannerRule.dragOutcome(translation: 40, predictedTranslation: 180), .settle)
    }

    func test_dragOutcome_lightFlickUp_stowsWithoutCutting() {
        XCTAssertEqual(CallInAppBannerRule.dragOutcome(translation: -24, predictedTranslation: -60), .stow)
        XCTAssertEqual(CallInAppBannerRule.dragOutcome(translation: -10, predictedTranslation: -90), .stow)
    }

    func test_dragOutcome_tinyMoves_settleBack() {
        XCTAssertEqual(CallInAppBannerRule.dragOutcome(translation: 20, predictedTranslation: 30), .settle)
        XCTAssertEqual(CallInAppBannerRule.dragOutcome(translation: -8, predictedTranslation: -20), .settle)
    }

    /// #24303 — tirée vers le bas, la carte ne se DÉPLACE plus : elle s'étire.
    func test_dragOffset_downward_neverMovesTheCard() {
        XCTAssertEqual(CallInAppBannerRule.dragOffset(translation: 40), 0)
        XCTAssertEqual(CallInAppBannerRule.dragOffset(translation: 200), 0)
    }

    func test_stretch_followsTheFingerThenResists_boundedByTheRoomLeft() {
        let room: CGFloat = 600
        XCTAssertGreaterThan(CallInAppBannerStretch.stretch(translation: 20, room: room), 18, "au départ la carte suit le doigt")
        XCTAssertLessThan(CallInAppBannerStretch.stretch(translation: 400, room: room), 300, "puis résiste de plus en plus")
        XCTAssertLessThan(CallInAppBannerStretch.stretch(translation: 120, room: room), CallInAppBannerStretch.stretch(translation: 200, room: room))
        XCTAssertLessThan(CallInAppBannerStretch.stretch(translation: 10_000, room: room), room)
        XCTAssertEqual(CallInAppBannerStretch.stretch(translation: -80, room: room), 0, "vers le haut rien ne s'étire")
    }

    func test_stretchedCard_takesTheFullScreenShape_asItGrows() {
        XCTAssertEqual(CallInAppBannerStretch.progress(stretch: 0, room: 600), 0)
        XCTAssertEqual(CallInAppBannerStretch.progress(stretch: 300, room: 600), 0.5)
        XCTAssertEqual(CallInAppBannerStretch.progress(stretch: 900, room: 600), 1)
        XCTAssertEqual(CallInAppBannerStretch.cornerRadius(progress: 0), CallInAppBannerMetrics.cornerRadius)
        XCTAssertEqual(CallInAppBannerStretch.cornerRadius(progress: 1), 0)
        XCTAssertEqual(CallInAppBannerStretch.marginScale(progress: 0), 1)
        XCTAssertEqual(CallInAppBannerStretch.marginScale(progress: 0.25), 0.75)
    }

    func test_room_isWhatSeparatesTheCardFromTheBottomOfTheScreen() {
        XCTAssertEqual(CallInAppBannerStretch.room(windowHeight: 800, cardBottom: 260), 540)
        XCTAssertEqual(CallInAppBannerStretch.room(windowHeight: 200, cardBottom: 260), 0)
    }

    func test_dragOffset_upwardIsElasticToo() {
        let up = CallInAppBannerRule.dragOffset(translation: -80)
        XCTAssertLessThan(up, -30, "vers le haut la carte suit le doigt")
        XCTAssertGreaterThan(up, -80, "avec une résistance élastique")
        XCTAssertGreaterThan(CallInAppBannerRule.dragOffset(translation: -400), -160, "et une butée")
    }

    func test_openedMode_incomingRinging_answersThenFullScreen() {
        XCTAssertEqual(CallInAppBannerRule.openStep(callState: .ringing(isOutgoing: false)), .answerFullScreen)
        XCTAssertEqual(CallInAppBannerRule.openStep(callState: .connected), .fullScreen)
    }

    func test_stowedMode_isTheReducedPill() {
        XCTAssertEqual(CallInAppBannerRule.stowedMode, .pip)
    }

    func test_answeredMode_audioGoesToThePill_videoToTheVignette() {
        XCTAssertEqual(CallInAppBannerRule.answeredMode(isVideo: false), .pip)
        XCTAssertEqual(CallInAppBannerRule.answeredMode(isVideo: true), .bubble)
    }

    // MARK: - Le bandeau réduit rend la bannière tant que ça sonne

    func test_expansionTarget_incomingRinging_returnsBanner() {
        XCTAssertEqual(CallInAppBannerRule.expansionTarget(callState: .ringing(isOutgoing: false)), .banner)
    }

    func test_expansionTarget_connectedOrOutgoing_returnsFullScreen() {
        XCTAssertEqual(CallInAppBannerRule.expansionTarget(callState: .connected), .fullScreen)
        XCTAssertEqual(CallInAppBannerRule.expansionTarget(callState: .ringing(isOutgoing: true)), .fullScreen)
    }

    // MARK: - Partage d'écran : la capsule porte « Arrêter »

    func test_shareStartStep_bannerMode_becomesTheCapsule() {
        XCTAssertEqual(CallPipMorph.shareStartStep(from: .banner), .capsule)
    }

    // MARK: - Accessibilité

    func test_everyControl_hasDistinctNonEmptyVoiceOverLabel() {
        let labels = CallInAppBannerControl.allCases.map { CallInAppBannerCopy.label(for: $0, isOn: true) }
        XCTAssertFalse(labels.contains(where: \.isEmpty))
        XCTAssertEqual(Set(labels).count, labels.count)
    }

    func test_toggleLabels_sayTheNextAction() {
        XCTAssertNotEqual(
            CallInAppBannerCopy.label(for: .microphone, isOn: true),
            CallInAppBannerCopy.label(for: .microphone, isOn: false)
        )
        XCTAssertNotEqual(
            CallInAppBannerCopy.label(for: .camera, isOn: true),
            CallInAppBannerCopy.label(for: .camera, isOn: false)
        )
    }

    func test_tapTarget_isAtLeast44Points() {
        XCTAssertGreaterThanOrEqual(CallInAppBannerMetrics.tapTarget, 44)
    }

    func test_motion_reduceMotion_fadesInsteadOfSliding() {
        XCTAssertTrue(CallInAppBannerMotion.slides(reduceMotion: false))
        XCTAssertFalse(CallInAppBannerMotion.slides(reduceMotion: true))
    }
    // MARK: - #24396 Un appel entrant rangé reste un appel ENTRANT

    func test_stowedIncoming_isIncoming_onlyWhileTheCallRingsAtMe() {
        XCTAssertTrue(CallStowedIncomingRule.isIncoming(.ringing(isOutgoing: false)))
        XCTAssertFalse(CallStowedIncomingRule.isIncoming(.ringing(isOutgoing: true)))
        XCTAssertFalse(CallStowedIncomingRule.isIncoming(.connecting))
        XCTAssertFalse(CallStowedIncomingRule.isIncoming(.connected))
    }

    func test_stowedControls_incoming_hearTheCallerThenAnswer_neverHangUp() {
        let controls = CallStowedIncomingRule.controls(callState: .ringing(isOutgoing: false))
        XCTAssertEqual(controls, [.callerSound, .answer])
        XCTAssertFalse(controls.contains(.hangUp), "rangé, un appel qui sonne ne se raccroche pas : il se décroche")
        XCTAssertFalse(controls.contains(.microphone), "avant le décroché, le micro ne coupe pas le mien")
    }

    func test_stowedControls_answered_keepMicSpeakerHangUp() {
        let live = [CallStowedControl.microphone, .speaker, .hangUp]
        XCTAssertEqual(CallStowedIncomingRule.controls(callState: .connected), live)
        XCTAssertEqual(CallStowedIncomingRule.controls(callState: .connecting), live)
        XCTAssertEqual(CallStowedIncomingRule.controls(callState: .ringing(isOutgoing: true)), live)
    }

    func test_stowedTitle_incoming_saysIncomingCall_answeredSaysNothing() {
        XCTAssertEqual(
            CallStowedIncomingRule.title(callState: .ringing(isOutgoing: false), isVideo: true),
            CallInAppBannerCopy.status(phase: .incoming, isVideo: true, duration: "")
        )
        XCTAssertEqual(
            CallStowedIncomingRule.title(callState: .ringing(isOutgoing: false), isVideo: false),
            CallInAppBannerCopy.status(phase: .incoming, isVideo: false, duration: "")
        )
        XCTAssertNotEqual(
            CallStowedIncomingRule.title(callState: .ringing(isOutgoing: false), isVideo: true),
            CallStowedIncomingRule.title(callState: .ringing(isOutgoing: false), isVideo: false)
        )
        XCTAssertNil(CallStowedIncomingRule.title(callState: .connected, isVideo: true))
    }

    func test_pullTarget_incoming_bringsBackTheBanner_answeredDetachesTheVignette() {
        XCTAssertEqual(CallStowedIncomingRule.pullTarget(callState: .ringing(isOutgoing: false)), .banner)
        XCTAssertEqual(CallStowedIncomingRule.pullTarget(callState: .connected), .bubble)
        XCTAssertEqual(CallStowedIncomingRule.pullTarget(callState: .ringing(isOutgoing: true)), .bubble)
    }

    func test_mayCollapseToBubble_incoming_never_answeredUnlessSharing() {
        XCTAssertFalse(CallStowedIncomingRule.mayCollapseToBubble(callState: .ringing(isOutgoing: false), isSharing: false))
        XCTAssertTrue(CallStowedIncomingRule.mayCollapseToBubble(callState: .connected, isSharing: false))
        XCTAssertFalse(CallStowedIncomingRule.mayCollapseToBubble(callState: .connected, isSharing: true))
    }

    func test_stowedHint_incoming_isNotTheFullScreenHint() {
        let incoming = CallStowedIncomingRule.hint(callState: .ringing(isOutgoing: false))
        XCTAssertFalse(incoming.isEmpty)
        XCTAssertNotEqual(incoming, CallStowedIncomingRule.hint(callState: .connected))
    }

    // MARK: - #24396 La bannière revient du bandeau par un morphe

    func test_returnMorph_startsOnTheBand_endsOnTheCard() {
        let card = CGRect(x: 8, y: 60, width: 386, height: 200)
        let band = CGRect(x: 0, y: 54, width: 402, height: 64)
        XCTAssertEqual(CallBannerReturnMorph.frame(card: card, band: band, progress: 1), band)
        XCTAssertEqual(CallBannerReturnMorph.frame(card: card, band: band, progress: 0), card)
        let half = CallBannerReturnMorph.frame(card: card, band: band, progress: 0.5)
        XCTAssertEqual(half.height, 132, accuracy: 0.001)
    }

    func test_returnMorph_transform_scalesAndMovesTheCardOntoTheBand() {
        let card = CGRect(x: 8, y: 60, width: 386, height: 200)
        let band = CGRect(x: 0, y: 54, width: 402, height: 64)
        let start = CallBannerReturnMorph.transform(card: card, band: band, progress: 1)
        XCTAssertEqual(start.scale.width, 402.0 / 386.0, accuracy: 0.0001)
        XCTAssertEqual(start.scale.height, 64.0 / 200.0, accuracy: 0.0001)
        XCTAssertEqual(start.offset.width, -8, accuracy: 0.0001)
        XCTAssertEqual(start.offset.height, -6, accuracy: 0.0001)
        let rest = CallBannerReturnMorph.transform(card: card, band: band, progress: 0)
        XCTAssertEqual(rest.scale, CGSize(width: 1, height: 1))
        XCTAssertEqual(rest.offset, .zero)
    }

    func test_returnMorph_unmeasuredCard_staysAtRest() {
        let rest = CallBannerReturnMorph.transform(card: .zero, band: CGRect(x: 0, y: 0, width: 402, height: 64), progress: 1)
        XCTAssertEqual(rest.scale, CGSize(width: 1, height: 1))
        XCTAssertEqual(rest.offset, .zero)
    }

    func test_returnMorph_fades_bandOutAsItIsPulled_cardInAsItSettles() {
        XCTAssertEqual(CallBannerReturnMorph.bandOpacity(pullProgress: 0), 1)
        XCTAssertLessThan(CallBannerReturnMorph.bandOpacity(pullProgress: 1), 1)
        XCTAssertEqual(CallBannerReturnMorph.cardOpacity(progress: 0), 1)
        XCTAssertEqual(CallBannerReturnMorph.cardOpacity(progress: 1), CallBannerReturnMorph.bandOpacity(pullProgress: 1), accuracy: 0.0001,
                       "la carte reprend le bandeau là où il s'effaçait : aucun saut d'opacité")
    }

    func test_returnMorph_usesTheKitMorphToken() {
        XCTAssertEqual(CallBannerReturnMorph.motion, .morph)
    }

    func test_returnMorph_servesOnlyTheCallItWasPostedFor() {
        let arrival = CallBannerArrival(callId: "c1", form: CallForm(rect: CGRect(x: 0, y: 0, width: 10, height: 10), cornerRadius: 0, container: CGSize(width: 10, height: 10)))
        XCTAssertEqual(CallBannerReturnMorph.accepts(arrival, currentCallId: "c1"), arrival)
        XCTAssertNil(CallBannerReturnMorph.accepts(arrival, currentCallId: "c2"))
        XCTAssertNil(CallBannerReturnMorph.accepts(nil, currentCallId: "c1"))
    }

    // MARK: - #24396 Les choix d'avant le décroché suivent l'appel dans le bandeau

    func test_preAnswerMemory_remembersTheChoiceOfThisCallOnly() {
        let memory = IncomingPreAnswerMemory()
        let chosen = IncomingPreAnswer(microphoneOn: false, cameraOn: false)
        memory.remember(chosen, for: "c1")
        XCTAssertEqual(memory.choice(for: "c1"), chosen)
        XCTAssertEqual(memory.choice(for: "c2"), IncomingPreAnswer())
        XCTAssertEqual(memory.choice(for: nil), IncomingPreAnswer())
    }

    func test_preAnswerMemory_aCallWithoutIdentity_isNotRemembered() {
        let memory = IncomingPreAnswerMemory()
        memory.remember(IncomingPreAnswer(microphoneOn: false, cameraOn: true), for: nil)
        XCTAssertEqual(memory.choice(for: nil), IncomingPreAnswer())
    }
}
