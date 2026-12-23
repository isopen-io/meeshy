import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

struct StatusBubbleOverlay: View {
    @State private var delayed = DelayedActions()
    let status: StatusEntry
    let anchorPoint: CGPoint
    @Binding var isPresented: Bool
    var onRepublish: ((StatusEntry) -> Void)? = nil
    /// Touché du CONTENU du mood (pas la zone extérieure) → amorce la réponse.
    var onReplyTapped: (() -> Void)? = nil
    /// Réagir à l'humeur (#18110) — `nil` sur sa propre humeur.
    var reactionHandler: MoodReactionHandler? = nil

    private var theme: ThemeManager { ThemeManager.shared }
    @StateObject private var audioPlayer = AudioPlaybackManager()
    @State private var appearAnimation = false
    @State private var reactions = MoodReactionSelection()

    /// Décisions de layout pures — extraites pour être directement testables
    /// (`StatusBubbleOverlayLayoutTests`) sans construire de vue vivante.
    /// Idiome : `StoryViewerView+Content.reactionRollbackTarget`.
    ///
    /// Les deux mesurent le **conteneur** dans lequel la bulle est posée, jamais
    /// `UIScreen.main.bounds`. `.withStatusBubble()` est appliqué sur ~15 surfaces
    /// dont plusieurs feuilles (`FeedCommentsSheet`, `ConversationInfoSheet`,
    /// `ForwardPickerSheet`, `SharePickerView`…) : leurs bornes sont bien plus
    /// petites que l'écran physique — davantage encore dans une form sheet iPad,
    /// une colonne de split view, un Slide Over ou une fenêtre Stage Manager.
    /// La bulle est clippée par ce conteneur, donc c'est lui qui décide.
    nonisolated static func bubbleWidth(containerWidth: CGFloat) -> CGFloat {
        min(250, max(0, containerWidth - 48))
    }

    /// La bulle bascule au-dessus de son ancre dès que celle-ci occupe la moitié
    /// basse du conteneur : c'est de ce côté-là qu'il reste de la place. Le seuil
    /// se mesure sur le conteneur — `anchorY` y est déjà exprimé, l'écran non.
    nonisolated static func flipsAbove(anchorY: CGFloat, containerHeight: CGFloat) -> Bool {
        anchorY > containerHeight * 0.45
    }

    var body: some View {
        GeometryReader { parentGeo in
            let parentOrigin = parentGeo.frame(in: .global).origin
            let anchor = CGPoint(
                x: anchorPoint.x - parentOrigin.x,
                y: anchorPoint.y - parentOrigin.y
            )
            let bounds = parentGeo.size
            let bubbleW = Self.bubbleWidth(containerWidth: bounds.width)
            let showAbove = Self.flipsAbove(anchorY: anchor.y, containerHeight: bounds.height)
            // Décalé à droite de l'avatar : bord gauche de la bulle à anchor.x + 12
            let bubbleX = min(anchor.x + 12 + bubbleW / 2, bounds.width - bubbleW / 2 - 16)
            let dir: CGFloat = showAbove ? -1 : 1
            let dx = bubbleX - anchor.x

            ZStack {
                // Tap-to-dismiss — transparent, laisse passer les scrolls
                Color.clear
                    .contentShape(Rectangle())
                    .ignoresSafeArea()
                    .onTapGesture { dismiss() }
                    .simultaneousGesture(
                        DragGesture(minimumDistance: 3)
                            .onChanged { _ in dismiss() }
                    )
                    .allowsHitTesting(appearAnimation)
                    .accessibilityAddTraits(.isButton)
                    .accessibilityLabel(String(localized: "common.close", bundle: .main))
                    .accessibilityAction { dismiss() }

                thoughtCircle(size: 4)
                    .position(x: anchor.x + dx * 0.08, y: anchor.y + dir * 7)
                    .opacity(appearAnimation ? 1 : 0)
                    .meeshyAnimation(Self.appearCascade(rank: 0), reduced: Self.appearReduced, value: appearAnimation)
                thoughtCircle(size: 7)
                    .position(x: anchor.x + dx * 0.22, y: anchor.y + dir * 15)
                    .opacity(appearAnimation ? 1 : 0)
                    .meeshyAnimation(Self.appearCascade(rank: 1), reduced: Self.appearReduced, value: appearAnimation)
                thoughtCircle(size: 10)
                    .position(x: anchor.x + dx * 0.42, y: anchor.y + dir * 24)
                    .opacity(appearAnimation ? 1 : 0)
                    .meeshyAnimation(Self.appearCascade(rank: 2), reduced: Self.appearReduced, value: appearAnimation)
                bubbleContent
                    .frame(width: bubbleW)
                    .fixedSize(horizontal: false, vertical: true)
                    .contentShape(Rectangle())
                    .onTapGesture { replyTapped() }
                    // Un seul élément VoiceOver pour la bulle : le tap-pour-répondre est un
                    // `.onTapGesture` (invisible à VoiceOver) et le contenu imbrique des boutons
                    // (lecture audio, republier) qui seraient soit avalés par un `.combine`, soit
                    // inatteignables. `children: .ignore` + action par défaut = répondre, actions
                    // nommées (rotor) = lire l'audio / republier. Idiome 183i (CommunityLinksView).
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(bubbleAccessibilityLabel)
                    .accessibilityValue(bubbleAccessibilityValue)
                    .accessibilityHint(onReplyTapped != nil
                        ? String(localized: "status.bubble.reply_hint", defaultValue: "Toucher pour répondre à cette humeur", bundle: .main)
                        : "")
                    .accessibilityAddTraits(onReplyTapped != nil ? .isButton : [])
                    .accessibilityAction { replyTapped() }
                    .accessibilityActions { bubbleAccessibilityActions }
                    .position(x: bubbleX, y: anchor.y + dir * 52)
                    .scaleEffect(appearAnimation ? 1 : 0.2, anchor: showAbove ? .bottomLeading : .topLeading)
                    .opacity(appearAnimation ? 1 : 0)
                    .meeshyAnimation(Self.appearCascade(rank: 3), reduced: Self.appearReduced, value: appearAnimation)
            }
            // Geste d'échappement VoiceOver (scrub à deux doigts) : la bulle est un overlay ZStack,
            // pas une sheet système — sans ceci, un utilisateur VoiceOver n'a aucun moyen standard
            // de la fermer (le tap-to-dismiss extérieur est un `Color.clear` non focalisable).
            .dismissOnEscape { dismiss() }
        }
        .onAppear {
            appearAnimation = true
        }
        .onDisappear {
            // Stop-à-la-sortie déterministe : si la bulle est retirée sans passer par
            // dismiss()/replyTapped() (ex: currentEntry vidé ailleurs), l'audio d'humeur
            // ne doit pas fuir sur l'écran suivant (sinon dépend de la dealloc ARC).
            audioPlayer.stop()
        }
    }

    // MARK: - Apparition

    /// La bulle de pensée paraît en cascade, depuis l'avatar : le rebond discret
    /// du kit (K26 `rise`), décalé par rang. Sous « Réduire les animations »,
    /// son fondu court, sans décalage.
    static func appearCascade(rank: Int) -> Animation? {
        MeeshyMotion.animation(.rise, reduce: false)?.delay(MeeshyMotion.delay(index: rank))
    }

    static var appearReduced: Animation? { MeeshyMotion.animation(.rise, reduce: true) }

    // MARK: - Thought Circle

    private var avatarTint: Color { Color(hex: status.avatarColor) }

    private func thoughtCircle(size: CGFloat) -> some View {
        Circle()
            .fill(.ultraThinMaterial)
            .frame(width: size, height: size)
            .overlay(
                Circle().stroke(avatarTint.opacity(0.3), lineWidth: MeeshyBorder.hairline)
            )
            .shadow(color: Color.black.opacity(0.06), radius: 2, y: 1)
    }

    // MARK: - Bubble Content

    private var bubbleContent: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xsPlus) {
            if let audioUrl = status.audioUrl, !audioUrl.isEmpty {
                audioPlayerRow(urlString: audioUrl)
            } else if let content = status.content, !content.isEmpty {
                Text(content)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                    .foregroundStyle(theme.textPrimary)
                    .lineLimit(3)
                    .fixedSize(horizontal: false, vertical: true)
            }

            // "via @username" for republished statuses
            if let via = status.viaUsername {
                Text(String(localized: "status.bubble.via", defaultValue: "via @\(via)", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                    .foregroundStyle(theme.textMuted)
            }

            reactionRow

            if onRepublish != nil {
                Divider().opacity(0.3)
            }

            // Ancienneté + « Republier » (autres statuts uniquement) sur une seule ligne
            // basse séparée par un point médian — libère toute la largeur de la bulle
            // pour le texte de l'humeur au lieu de le partager avec le timestamp.
            HStack(spacing: MeeshySpacing.xs) {
                Text(status.timeAgo)
                    .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .medium))
                    .foregroundStyle(theme.textMuted)

                if onRepublish != nil {
                    MetaSeparator()
                        .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .medium))
                        .foregroundStyle(theme.textMuted)

                    Button {
                        dismiss()
                        onRepublish?(status)
                    } label: {
                        HStack(spacing: MeeshySpacing.xs) {
                            Image(systemName: "arrow.2.squarepath")
                                .font(MeeshyFont.relative(11))
                            Text(String(localized: "status.bubble.republish", defaultValue: "Republier", bundle: .main))
                                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .medium))
                        }
                        .foregroundColor(MeeshyColors.indigo400)
                    }
                }
            }
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.sm)
        // iOS 26 Liquid Glass — floating mood bubble. The SDK Compatibility wrapper
        // owns the gating + the .ultraThinMaterial fallback. The avatar-tinted
        // gradient hairline + elevation shadow stay as overlays ON the glass
        // (same idiom as FloatingCallPillView: adaptiveGlass + stroke overlay + shadow).
        .adaptiveGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous))
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous)
                .stroke(
                    LinearGradient(
                        colors: [avatarTint.opacity(0.3), Color.white.opacity(0.1)],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    ),
                    lineWidth: 0.5
                )
        )
        .shadow(color: Color.black.opacity(0.1), radius: 10, y: 4)
    }

    // MARK: - Audio Player

    /// L'humeur audio : le glyphe dans son anneau d'avancement (#21526). La
    /// barre linéaire qui le doublait est partie ; la cible s'étend en largeur
    /// seulement, la rangée de réactions étant juste dessous.
    private func audioPlayerRow(urlString: String) -> some View {
        Button {
            audioPlayer.togglePlayPause()
        } label: {
            StatusAudioPlayGlyph(
                isPlaying: audioPlayer.isPlaying,
                progress: AudioProgressRingRecipe.quantized(audioPlayer.progress),
                tint: avatarTint
            )
            .equatable()
            .frame(minWidth: MeeshyControlSize.tapTarget, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(audioToggleLabel)
        .frame(maxWidth: .infinity, alignment: .leading)
        .onAppear {
            audioPlayer.play(urlString: urlString)
        }
    }

    // MARK: - Accessibility

    private var hasAudio: Bool {
        guard let audioUrl = status.audioUrl else { return false }
        return !audioUrl.isEmpty
    }

    /// Libellé combiné de la bulle : contenu (texte ou « Humeur audio ») + ancienneté
    /// + « via @… » éventuel. Un seul élément VoiceOver (`children: .ignore`).
    private var bubbleAccessibilityLabel: String {
        var parts: [String] = []
        if hasAudio {
            parts.append(String(localized: "status.bubble.audio.a11yLabel", defaultValue: "Humeur audio", bundle: .main))
        } else if let content = status.content, !content.isEmpty {
            parts.append(content)
        }
        parts.append(status.timeAgo)
        if let via = status.viaUsername {
            parts.append(String(localized: "status.bubble.via", defaultValue: "via @\(via)", bundle: .main))
        }
        return parts.joined(separator: ", ")
    }

    /// Progression de lecture audio, formatée en pourcentage locale-aware (0 clé i18n).
    /// Vide pour une humeur texte (pas de valeur d'état à annoncer).
    private var bubbleAccessibilityValue: String {
        guard hasAudio else { return "" }
        return AudioWaveformChipLaw.spokenPercent(fraction: audioPlayer.progress)
    }

    private var audioToggleLabel: String {
        audioPlayer.isPlaying
            ? String(localized: "status.bubble.audio.stop", defaultValue: "Arrêter l'écoute", bundle: .main)
            : String(localized: "status.bubble.audio.play", defaultValue: "Écouter l'humeur", bundle: .main)
    }

    /// Actions secondaires exposées via le rotor VoiceOver (l'action par défaut = répondre).
    @ViewBuilder private var bubbleAccessibilityActions: some View {
        if hasAudio {
            Button(audioToggleLabel) {
                audioPlayer.togglePlayPause()
            }
        }
        if reactionHandler != nil {
            ForEach(MoodReactionSelection.emojis.filter { !reactions.placed.contains($0) }, id: \.self) { emoji in
                Button(MoodQuickReactionRow.accessibilityLabel(for: emoji)) {
                    react(with: emoji)
                }
            }
        }
        if onRepublish != nil {
            Button(String(localized: "status.bubble.republish", defaultValue: "Republier", bundle: .main)) {
                dismiss()
                onRepublish?(status)
            }
        }
    }

    // MARK: - React

    @ViewBuilder private var reactionRow: some View {
        if let reactionHandler {
            MoodQuickReactionRow(
                placed: reactions.placed,
                tint: avatarTint,
                onReact: react(with:)
            )
            .padding(.horizontal, -MeeshySpacing.xs)
            .onAppear { reactions = reactions.merging(reactionHandler.placed(status.id)) }
        }
    }

    private func react(with emoji: String) {
        guard let reactionHandler, reactions.begin(emoji) else { return }
        let statusId = status.id
        Task {
            let outcome = await reactionHandler.react(statusId, emoji)
            reactions.settle(emoji, outcome: outcome)
        }
    }

    // MARK: - Reply

    private func replyTapped() {
        guard let onReplyTapped else { return }
        audioPlayer.stop()
        onReplyTapped()
    }

    // MARK: - Dismiss

    private func dismiss() {
        audioPlayer.stop()
        appearAnimation = false
        delayed.run(after: .milliseconds(300)) {
            isPresented = false
        }
    }
}

/// Le glyphe d'une humeur audio dans son anneau d'avancement (K09) : un disque
/// de 18 pt à la teinte de l'auteur, l'anneau autour. Une feuille : elle ne se
/// redessine qu'au changement d'état ou au franchissement d'un pas.
struct StatusAudioPlayGlyph: View, Equatable {
    static let discDiameter: CGFloat = 18

    let isPlaying: Bool
    let progress: Double
    let tint: Color

    var body: some View {
        let ring = AudioProgressRingRecipe.resolve(discDiameter: Double(Self.discDiameter))
        ZStack {
            MeeshyProgressRing(
                progress: progress, label: nil, diameter: CGFloat(ring.ringDiameter),
                tint: .solid(tint), showsPercent: false, tone: .theme
            )
            .rotationEffect(.degrees(AudioWaveformChipLaw.ringRotationDegrees))
            // Glyphe dans un disque de dimension fixe : figé (déborderait s'il scalait, doctrine 86i) ; le bouton porte le libellé
            Image(systemName: isPlaying ? "stop.fill" : "play.fill")
                .font(.system(size: 8, weight: .bold))
                .foregroundStyle(Color.white)
                .frame(width: Self.discDiameter, height: Self.discDiameter)
                .background(Circle().fill(tint))
        }
    }
}
