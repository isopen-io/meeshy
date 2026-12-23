import XCTest
@testable import Meeshy

/// #19696 — réduite, la vignette de l'appel ne porte aucun bouton d'appel, ni mini-menu à l'appui
/// long ni barre aux paliers rectangle. Le toucher rend le plein écran, où vivent les commandes.
/// #24128 — elle ne montre que l'autre (sa vidéo, sinon son avatar), ma caméra quand elle est
/// allumée, une icône d'état anormal, et l'icône de mon partage, dont le toucher propose
/// « Arrêter le partage » : garde de confidentialité, pas commande d'appel.
@MainActor
final class CallBubbleViewMiniMenuWiringTests: XCTestCase {

    private func callBubbleViewSource() throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallBubbleView.swift"))
    }

    func test_reducedCall_carriesNoCallButton() throws {
        let source = try callBubbleViewSource()
        for gone in ["callManager.toggleMute()", "callManager.toggleSpeaker()", "callManager.endCall()",
                     "muteButton", "speakerButton", "hangupButton", "tierControlBar", "LongPressGesture", "isMenuRevealed"] {
            XCTAssertFalse(source.contains(gone), "« \(gone) » ne vit plus sur l'appel réduit")
        }
    }

    /// #24128 — la vignette ne montre que des images : l'autre, et ma caméra quand elle est allumée.
    func test_reducedCall_showsThePerson_withoutNameNorDuration() throws {
        let source = try callBubbleViewSource()
        XCTAssertTrue(source.contains("CallDockMorphFace(size: size, cornerRadius: corners.smallest, progress: dockProgress, callManager: callManager)")
            && faceDrawsTheParticipant(),
                      "la vignette porte la vidéo de l'autre, sinon son avatar (#19701 : plus de disque)")
        XCTAssertFalse(source.contains("CallReducedCaption("), "plus d'étiquette « nom · durée » sur la vignette (#24128)")
        XCTAssertFalse(source.contains("TransientCallSignalGlyph("), "plus de barres de signal quand tout va bien (#24128)")
        XCTAssertTrue(source.contains("CallReducedFrame.resolve("), "ce que la vignette montre se décide par la loi pure")
        XCTAssertTrue(source.contains("CallReducedSelfInset("), "ma caméra en incrustation")
        XCTAssertTrue(source.contains("CallReducedStateBadge(icon: abnormal)"), "un état anormal se dit par une icône")
    }

    func test_tapOnBubble_expandsToFullScreen() throws {
        let source = try callBubbleViewSource()
        XCTAssertTrue(source.contains(".onTapGesture { expandToFullScreen(in: geometry) }"))
    }

    /// #24128 — pendant mon partage, une icône ; la toucher propose « Arrêter le partage », dans
    /// le cadre touchable de la fenêtre passe-plat (une feuille système tomberait hors d'atteinte).
    func test_shareStop_isProposedByTheShareIcon_whileSharing() throws {
        let source = try callBubbleViewSource()
        XCTAssertTrue(source.contains("CallReturnPoint.showsShareStop(isSharing: callManager.screenShare.isSharing)"))
        XCTAssertTrue(source.contains("CallReducedShareBadge(isProposingStop: isProposingShareStop)"))
        XCTAssertTrue(source.contains("CallStopButton("), "#25705 — le « Arrêter » unique de l'appel")
        XCTAssertTrue(source.contains("callManager.screenShare.stopSharing()"), "confirmer arrête le partage, par l'action de toujours")
        XCTAssertFalse(source.contains("confirmationDialog"), "une feuille système tomberait hors du cadre touchable de la fenêtre passe-plat")
    }

    // MARK: - La loi de la vignette (#24128)

    private func frame(
        cameraOn: Bool = false,
        track: Bool = true,
        suspended: Bool = false,
        sharing: Bool = false,
        peerMuted: Bool = false
    ) -> CallReducedFrame {
        CallReducedFrame.resolve(
            isLocalVideoEnabled: cameraOn,
            hasLocalVideoTrack: track,
            isLocalVideoSuspended: suspended,
            isSharingScreen: sharing,
            isPeerMuted: peerMuted
        )
    }

    func test_frame_nominal_showsOnlyThePeer() {
        XCTAssertEqual(frame(), CallReducedFrame(showsSelfInset: false, showsShareBadge: false, abnormal: nil))
    }

    func test_frame_myInset_iffMyCameraIsOnAndLive() {
        XCTAssertTrue(frame(cameraOn: true).showsSelfInset)
        XCTAssertFalse(frame(cameraOn: false).showsSelfInset)
        XCTAssertFalse(frame(cameraOn: true, track: false).showsSelfInset, "sans piste locale, rien à montrer")
        XCTAssertFalse(frame(cameraOn: true, suspended: true).showsSelfInset, "une caméra suspendue n'est pas allumée")
    }

    func test_frame_shareBadge_iffIShare() {
        XCTAssertTrue(frame(sharing: true).showsShareBadge)
        XCTAssertFalse(frame().showsShareBadge)
    }

    func test_frame_peerMicOff_isTheOnlyBadge() {
        XCTAssertEqual(frame(peerMuted: true).abnormal, .peerMuted)
        XCTAssertNil(frame().abnormal)
    }

    /// #24308 — la vignette ne porte aucun indicateur de qualité : il vit dans « Qualité de l'appel » en plein
    /// écran et sur le bandeau du haut.
    func test_vignette_mountsNoQualityIndicator() throws {
        let source = AppSourceGuard.stripComments(try callBubbleViewSource())
        for quality in ["isReconnecting", "isNetworkLost", "isSignalingDegraded", "signalStrength", "connectionQuality"] {
            XCTAssertFalse(source.contains(quality), "\(quality) — la qualité ne se lit plus sur la vignette")
        }
        let banner = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/FloatingCallPillView.swift"))
        XCTAssertTrue(banner.contains("TransientCallSignalGlyph(strength: signalStrength"), "le bandeau du haut garde le signal")
        let screen = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Connected.swift", alsoIncluding: ["Meeshy/Features/Call/Views/CallView+AudioStage.swift"]))
        XCTAssertTrue(screen.contains(".callQualityDetailTrigger(isPresented:"), "le plein écran garde « Qualité de l'appel »")
    }

    func test_frame_accessibilityLabel_namesThePeer_theCallState_andWhatTheIconsSay() {
        let label = frame(sharing: true, peerMuted: true).accessibilityLabel(callState: "Appel en cours", peerName: "Awa")

        XCTAssertTrue(label.hasPrefix("Appel en cours — Awa"))
        XCTAssertTrue(label.contains(CallStateIcon.peerMuted.accessibilityLabel))
        XCTAssertTrue(label.contains(CallReducedFrame.sharingLabel))
        XCTAssertEqual(frame().accessibilityLabel(callState: "Appel en cours", peerName: nil), "Appel en cours")
        XCTAssertEqual(frame().accessibilityLabel(callState: "Appel en cours", peerName: ""), "Appel en cours")
    }

    func test_frame_labels_comeFromTheCatalogue() {
        XCTAssertFalse(CallReducedFrame.sharingLabel.hasPrefix("call.reduced"))
        XCTAssertFalse(CallReducedFrame.stopShareLabel.hasPrefix("call.reduced"))
        XCTAssertNotEqual(CallReducedFrame.sharingLabel, CallReducedFrame.stopShareLabel)
    }

    private func faceDrawsTheParticipant() -> Bool {
        let face = (try? AppSourceGuard.unit("Meeshy/Features/Call/Views/CallDockMorphFace.swift")) ?? ""
        return face.contains("CallParticipantVisual(width: size.width, height: size.height, cornerRadius: cornerRadius, callManager: callManager")
    }
}
