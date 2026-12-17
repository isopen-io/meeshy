import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

// Le chrome du haut de l'écran d'appel : Réduire · Image dans l'image ·
// Conversation (#17329, `CallHeaderRule`), la capsule de droite (#17341,
// `CallHeaderCapsuleRule`) et le passage vers la conversation pendant l'appel.
// Sorti de `CallView.swift` (hors budget de taille, #8276). #17323 — ses
// boutons sont des verres interactifs voisins, composés dans un
// `AdaptiveGlassContainer`.

extension CallView {
    // MARK: - Top Chrome

    var headerActions: [CallHeaderAction] {
        CallHeaderRule.actions(CallHeaderContext(
            canActivateSystemPiP: callManager.canActivateSystemPiP,
            isSystemPiPActive: callManager.isSystemPiPActive,
            hasConversation: callManager.conversationId != nil
        ))
    }

    /// #24195 — l'indicateur au-dessus des boutons, ou dessous quand ma vignette est en haut à gauche.
    var indicatorPlacement: CallHeaderIndicatorPlacement {
        CallHeaderIndicatorPlacement.resolve(selfTileCorner: pipCorner, isSelfTileShown: selfTileBannerNeighbor != nil)
    }

    /// La rangée de l'indicateur, que la pile de bannières et l'en-tête compact laissent au-dessus d'eux.
    var headerIndicatorRowClearance: CGFloat {
        headerCapsule != nil ? CallHeaderIndicatorPlacement.rowHeight + CallHeaderIndicatorPlacement.gap : 0
    }

    /// Minimize-to-PiP affordance + image dans l'image + ouverture de la conversation, et l'indicateur (#24195).
    var topChrome: some View {
        CallTopChrome(placement: indicatorPlacement, showsIndicator: headerCapsule != nil, isChromeVisible: isChromeVisible, reduceMotion: reduceMotion, topInset: Self.chromeTopInset) {
            headerButtonsRow
        } indicator: {
            durationChip
        }
        .task(id: callManager.conversationId) { await refreshHeaderNames() }
    }

    /// Réduire · Image dans l'image · Conversation, en verres voisins (#17323).
    var headerButtonsRow: some View {
        AdaptiveGlassContainer(spacing: CallControlGlassMetrics.containerSpacing) {
            HStack(spacing: MeeshySpacing.sm) {
                ForEach(headerActions, id: \.self) { action in
                    headerButton(action)
                        .transition(reduceMotion ? .opacity : .opacity.combined(with: .scale(scale: 0.8)))
                }
            }
            .animation(disclosureAnimation, value: headerActions)
        }
    }

    @ViewBuilder
    private func headerButton(_ action: CallHeaderAction) -> some View {
        switch action {
        case .minimize:
            headerGlassButton(
                symbol: "chevron.down",
                glyphSize: 16,
                label: String(localized: "call.minimize", defaultValue: "Réduire", bundle: .main),
                hint: String(localized: "call.minimize.hint", defaultValue: "Garde l'appel en cours dans une bannière flottante", bundle: .main),
                action: { collapseIntoPip() }
            )
        case .pictureInPicture:
            pictureInPictureHeaderButton()
        case .conversation:
            // #8436 — la SEULE porte vers la conversation pendant l'appel (plus
            // d'action « Messages ») : ouvrir la conversation (DM) de
            // l'interlocuteur tout en gardant l'appel actif, minimisé en pilule.
            headerGlassButton(
                symbol: "bubble.left.and.bubble.right.fill",
                glyphSize: 15,
                label: String(localized: "call.openConversation", defaultValue: "Conversation", bundle: .main),
                hint: String(localized: "call.openConversation.hint", defaultValue: "Ouvre la conversation en gardant l'appel actif", bundle: .main),
                action: { openConversationDuringCall() }
            )
        }
    }

    /// PiP système : offert si l'appel y est éligible, ou pour en sortir (`CallHeaderRule`).
    func pictureInPictureHeaderButton() -> some View {
        let isActive = callManager.isSystemPiPActive
        return headerGlassButton(
            symbol: isActive ? "pip.exit" : "pip.enter",
            glyphSize: 16,
            isActive: isActive,
            label: isActive
                ? String(localized: "call.control.pip.exit", defaultValue: "Quitter le mode Picture-in-Picture", bundle: .main)
                : String(localized: "call.control.pip", defaultValue: "Réduire en Picture-in-Picture", bundle: .main),
            hint: isActive ? nil : String(localized: "call.control.pip.hint", defaultValue: "Ferme l'écran d'appel et garde la vidéo dans une fenêtre flottante", bundle: .main)
        ) {
            if isActive {
                callManager.stopSystemPiP()
            } else {
                enterSystemPiP()
            }
        }
    }

    private func headerGlassButton(symbol: String, glyphSize: CGFloat, isActive: Bool = false, label: String, hint: String?, action: @escaping () -> Void) -> some View {
        CallHeaderGlassButton(symbol: symbol, glyphSize: glyphSize, isActive: isActive, label: label, hint: hint, action: action)
    }

    // MARK: - La capsule de droite (#17341)

    /// Les noms de la capsule, lus dans la conversation en cache : aucune requête.
    @MainActor
    func refreshHeaderNames() async {
        let conversationId = callManager.conversationId
        let conversation: MeeshyConversation?
        if let conversationId, !conversationId.isEmpty {
            conversation = await CallConversationCache.shared.cachedConversation(id: conversationId)
        } else {
            conversation = nil
        }
        headerNames = CallHeaderNames.resolve(conversation: conversation, knownGroupTitle: mesh.groupTitle(for: conversationId))
    }

    /// En audio, le nom et la durée sont sous l'avatar : la capsule n'y porte que le réseau dégradé.
    var headerCapsule: CallHeaderCapsule? {
        let isEstablished: Bool
        switch callManager.callState {
        case .connected: isEstablished = true
        case .reconnecting: isEstablished = callManager.hasEstablishedMedia
        default: isEstablished = false
        }
        return CallHeaderCapsuleRule.resolve(CallHeaderCapsuleInput(
            layout: isGroupStage ? .group : (callManager.isVideoUIActive ? .video : .audio),
            isEstablished: isEstablished,
            isNetworkDegraded: signalStrength.isDegraded || callManager.isRemoteQualityDegraded || isConnectionDegraded,
            givenName: headerNames.givenName,
            displayName: callManager.remoteUsername,
            groupName: headerNames.groupName ?? mesh.groupTitle(for: callManager.conversationId),
            participantCount: callParticipantCount,
            receivesScreen: callManager.screenShare.isRemoteSharing
        ))
    }

    // MARK: - Open Conversation During Call

    /// #24156 — une VIDÉO se contracte vers sa vignette, un AUDIO vers le bandeau. Voir `CallPipMorph.contract`.
    func collapseIntoPip() {
        HapticFeedback.medium()
        let mode = CallReducedForm.reducedMode(isVideo: callManager.isVideoUIActive)
        pipMorphTarget = CallShareCapsuleMotion.window(reduceMotion: reduceMotion, reducingTo: mode, bubbleEdge: callManager.bubbleEdge, verticalFraction: callManager.bubbleVerticalFraction, tier: callManager.bubbleSizeTier)
        CallPipMorph.contract(into: callManager, mode: mode, reduceMotion: reduceMotion, progress: $pipMorphProgress)
    }

    /// #8435 — le bouton PiP et le glissé : la fenêtre système démarre, et
    /// son démarrage ferme le plein écran (`CallPiPPolicy.displayModeOnStart`,
    /// appliqué par `CallManager`). AVKit refuse en silence quand la fenêtre
    /// n'est pas possible : passé le délai, le geste retombe sur la pastille
    /// plutôt que de rester sans effet.
    func enterSystemPiP() {
        HapticFeedback.medium()
        callManager.startSystemPiP()
        Task { @MainActor in
            _ = await cancellableSleep(for: .milliseconds(600))
            guard CallPiPPolicy.shouldFallBackToPill(
                isPiPActive: callManager.isSystemPiPActive,
                displayMode: callManager.displayMode
            ) else { return }
            collapseIntoPip()
        }
    }

    func leaveFullScreen(_ outcome: CallSwipeDownOutcome) {
        switch outcome {
        case .none: return
        case .reduce: collapseIntoPip()
        }
    }

    /// Minimise l'appel en pilule flottante (PiP, exactement comme le chevron)
    /// PUIS ouvre la conversation (DM) de l'interlocuteur — l'utilisateur peut
    /// consulter/écrire dans le chat pendant l'appel, puis revenir au plein écran
    /// via la pilule. Réutilise le canal de navigation `.navigateToConversation`
    /// déjà observé par RootView (iPhone) et iPadRootView (iPad) — même point
    /// d'entrée que la création de conversation et les deep links — plutôt que de
    /// dépendre d'un Router injecté qui ne traverse pas la frontière du
    /// `.fullScreenCover`.
    func openConversationDuringCall() {
        guard let conversationId = callManager.conversationId else { return }
        collapseIntoPip()
        Task { await CallConversationOpener.open(conversationId: conversationId) }
    }
}
