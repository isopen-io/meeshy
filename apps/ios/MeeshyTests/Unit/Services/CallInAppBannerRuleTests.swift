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

    func test_dragOffset_downwardElasticIsPronounced() {
        XCTAssertLessThan(CallInAppBannerRule.dragOffset(translation: 200), 100, "tirer 200 pt n'avance la carte que de moins de 100 pt")
        XCTAssertGreaterThan(CallInAppBannerRule.dragOffset(translation: 40), 10, "le doigt emmène quand même la carte")
        XCTAssertLessThan(CallInAppBannerRule.dragOffset(translation: 120), CallInAppBannerRule.dragOffset(translation: 200))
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
}
