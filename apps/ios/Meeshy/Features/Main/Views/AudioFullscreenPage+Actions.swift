import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

extension AudioFullscreenPage {
    // MARK: - Bas : la légende, les langues, et le rail d'actions

    /// **La géographie de la galerie** : ce qui DIT la pièce à gauche (légende,
    /// langues), ce qu'on en FAIT dans la colonne de droite — Réagir, Répondre,
    /// Télécharger, Kernel, Post it, dans l'ordre de la loi des actions d'un média (#25188).
    var bottomBar: some View {
        HStack(alignment: .bottom, spacing: MeeshySpacing.md) {
            captionAndLanguages
                .frame(maxWidth: .infinity, alignment: .leading)
            if showsActionRail { actionRail }
        }
    }

    /// **Le rail et la marque de traduction restent à l'écran** (porteur):
    /// seuls la barre du haut et le transport s'effacent pendant l'écoute. Les
    /// boutons sont NUS — leurs disques de verre, sans plaque derrière.
    var actionRail: some View {
        FullscreenActionRail { actionButtons }
            .mediaSaveFlow(saveCoordinator).environment(\.composerPanelTint, accent)
    }

    var captionAndLanguages: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            caption
            SocialTranslationMark(content: voiceContent, translation: translation, tint: accent)
        }
    }

    @ViewBuilder
    private var caption: some View {
        let captionText = item.caption.trimmingCharacters(in: .whitespacesAndNewlines)
        if !captionText.isEmpty {
            MessageTextRenderer.render(
                captionText,
                fontSize: 14,
                color: MeeshyColors.textSecondary(isDark: isDark),
                mentionColor: MeeshyColors.mentionColor(isDark: isDark),
                hashtagColor: MeeshyColors.hashtagColor(isDark: isDark),
                accentColor: accent,
                mentionDisplayNames: mentionDisplayNames.isEmpty ? nil : mentionDisplayNames
            )
            .multilineTextAlignment(.leading)
            .lineLimit(2)
            .fixedSize(horizontal: false, vertical: true)
            .tint(accent)
        }
    }

    /// G3 (#22799) : la rangée porte « Kernel » derrière la porte de sortie de
    /// la page, même quand Réagir et Répondre n'y sont pas.
    var offersKernelKeep: Bool {
        exitGate.mayLeave(attachment.id)
            && AudioFullscreenKernelKeep.offers(attachment, context: kernelKeep, kernelAvailable: KernelEntryAvailability.isAvailable())
    }

    /// « Télécharger » n'a qu'un chemin, la rangée (#22963).
    private var offersSave: Bool { AudioFullscreenSave.offers(attachment, mayLeave: exitGate.mayLeave(attachment.id)) }

    var showsActionRail: Bool { !offer.isEmpty || offersKernelKeep || offersSave }

    /// L'ordre et les noms viennent de la loi des actions d'un média (#25188) :
    /// les mêmes que la galerie et que le menu d'une pièce de la bulle. Les
    /// verdicts de protection sont déjà dans `offer` et `offersKernelKeep`.
    private var railActions: [MediaPieceAction] {
        MediaPieceActionLaw.actions(MediaPieceActionLaw.Offers(react: offer.react, reply: offer.reply, save: offersSave,
                                                              keepInKernel: offersKernelKeep, postIt: offer.compose),
                                    isProtected: false)
    }

    private var actionButtons: some View {
        ForEach(railActions, id: \.self) { action in
            actionButton(action)
        }
    }

    @ViewBuilder
    private func actionButton(_ action: MediaPieceAction) -> some View {
        switch action {
        case .react:
            FullscreenActionButton.react(
                label: action.label,
                hint: String(localized: "media.react.hint",
                             defaultValue: "Affiche la rangée d'émojis pour réagir à ce média.", bundle: .main),
                style: .disc(.adaptive),
                isOpen: isReactionOpen
            ) {
                onReact()
            }
        case .reply:
            FullscreenActionButton.reply(
                label: action.label,
                hint: String(localized: "media.reply.hint.inPlace",
                             defaultValue: "Ouvre la zone de saisie au-dessus de ce média, en le citant.", bundle: .main),
                style: .disc(.adaptive),
                isOpen: isReplyOpen
            ) {
                onReply()
            }
        case .postIt:
            FullscreenActionButton(
                systemImage: action.symbol,
                label: action.label,
                hint: String(localized: "media.compose.hint",
                             defaultValue: "Ouvre le composer avec ce média posé.", bundle: .main),
                style: .disc(.adaptive)
            ) {
                onCompose()
            }
        case .keepInKernel:
            FullscreenActionButton(
                systemImage: action.symbol,
                label: action.label,
                hint: kernelKeep.source == .publication ? KernelBookmarkCopy.linkOnly
                    : String(localized: "kernel.keep.audio.hint",
                             defaultValue: "Garde une copie chiffrée de ce son dans ton Kernel. La transcription n'est pas gardée.", bundle: .main),
                style: .disc(.adaptive)
            ) {
                saveCoordinator.exitGate = exitGate
                Task { await kernelKeep.keep(AudioFullscreenKernelKeep.request(for: attachment).from(item.authorName, at: item.createdAt),
                                             through: saveCoordinator) }
            }
        case .save:
            ContentExitGated(contentId: attachment.id) { downloadButton }
        case .forward, .imager:
            EmptyView()
        }
    }

    // MARK: - Lecture

    func startPlayback() {
        onPlaybackRequested(attachment.id)
        playThroughCoordinator(urlString: currentAudioUrl)
        loadWaveform()
    }

    /// Route toute lecture démarrée depuis le plein écran vers le coordinator
    /// partagé : si l'attachment est déjà la piste active, seule l'URL change
    /// (variante de langue) — contexte et file survivent. Si une AUTRE page
    /// de la MÊME conversation est déjà en session (swipe entre pages du
    /// pager), `playKeepingQueue` bascule la tête sans rouvrir de session.
    /// Sinon, démarre une nouvelle session.
    ///
    /// **Dans les trois cas, la suite est celle du plein écran** (#10383) :
    /// tous les vocaux reçus après celui-ci, dans l'ordre de réception. La fin
    /// d'un vocal n'y passe que si « Lecture automatique » est activée (#26782) ;
    /// un « suivant » touché, toujours. Le conteneur rend la file
    /// de la conversation (les non écoutés) en se refermant.
    func playThroughCoordinator(urlString: String) {
        let coordinator = ConversationAudioCoordinator.sharedForTesting
        let upcoming = upcomingQueue()
        if coordinator.isActive(attachmentId: attachment.id) {
            let translated = urlString != attachment.fileUrl
            if urlString != player.currentUrl {
                coordinator.playVariant(urlString: urlString, language: translated ? selectedLanguage : item.originalLanguage, isTranslated: translated)
            }
            coordinator.replaceUpcoming(upcoming)
            return
        }
        let queued = item.queuedAudio(urlString: urlString)
        if let activeConv = coordinator.activeContext?.conversationId,
           !queued.conversationId.isEmpty, activeConv == queued.conversationId {
            coordinator.playKeepingQueue(queued)
            coordinator.replaceUpcoming(upcoming)
            return
        }
        coordinator.play(
            current: queued,
            tail: upcoming,
            conversationName: item.nowPlayingContextName,
            conversationArtworkURL: item.authorAvatarURL
        )
    }

    func loadWaveform() {
        guard heroTrack == .waveform else {
            if heroTrack == .spectrum { spectrogram.analyze(urlString: currentAudioUrl) }
            return
        }
        let url = currentAudioUrl
        let resolved = MeeshyConfig.resolveMediaURL(url)?.absoluteString ?? url
        Task {
            if let data = try? await CacheCoordinator.shared.audio.data(for: resolved) {
                waveformAnalyzer.analyze(data: data)
            }
        }
    }
}

// MARK: - Le fond du plein écran audio

/// **Le sol d'un vocal : la surface du thème, éclairée par l'accent de la
/// conversation.** Clair en clair, sombre en sombre — le mode « système » est
/// déjà résolu par l'environnement. Fixe sous le pager : il ne glisse pas avec
/// les pages, comme le sol noir de la galerie.
struct AudioFullscreenBackdrop: View {
    let accentHex: String
    let isDark: Bool

    var body: some View {
        let accent = Color(hex: accentHex)
        GeometryReader { proxy in
            let extent = max(proxy.size.width, proxy.size.height)
            ZStack {
                MeeshyColors.backgroundPrimary(isDark: isDark)
                RadialGradient(colors: [accent.opacity(isDark ? 0.42 : 0.22), .clear],
                               center: UnitPoint(x: 0.5, y: 0.22),
                               startRadius: 0, endRadius: extent * 0.62)
                RadialGradient(colors: [MeeshyColors.indigo500.opacity(isDark ? 0.18 : 0.08), .clear],
                               center: UnitPoint(x: 0.1, y: 1),
                               startRadius: 0, endRadius: extent * 0.55)
            }
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
