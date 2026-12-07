import SwiftUI
import MeeshyUI
import AVFoundation
import Combine
import MeeshySDK

// MARK: - Extracted from UniversalComposerBar.swift

// ============================================================================
// MARK: - Envoi & détection de langue
// ============================================================================
//
// Découpage mécanique du fichier (#4104, budget 800–1100 lignes/fichier) —
// porte l'acte d'envoi et ce qui l'entoure : bouton d'action (micro/envoi),
// transition tourbillon, emojis de repli de la bande, bouton d'envoi, logique d'envoi,
// détection de langue en temps réel, et l'expansion/mise au focus du
// champ. Aucun changement de comportement, seulement un déplacement de
// lignes.

extension UniversalComposerBar {

    // ========================================================================
    // MARK: - Action Button: Mic / Send
    // ========================================================================

    /// Always MOUNTS the same 44×44 slot — it never collapses, so nothing
    /// reflows the moment content lands (bug du slot effondré). Tant qu'il n'y a
    /// rien à envoyer, le bouton est INVISIBLE (#3920) ; il entre et sort par
    /// `AnyTransition.composerTourbillon`.
    ///
    /// **Plus rien d'autre à droite du champ** (#22692) : les emojis rapides qui occupaient l'emplacement au repos
    /// (#3927) vivent désormais dans la bande unique, tirés du texte (loi 9).
    /// L'emplacement reviendra au sticker suggéré (#22485, loi 11).
    static let sendSlotWidth: CGFloat = 44

    /// **L'hôte sait envoyer un cadre à mots** — sans lui, l'appui long du
    /// bouton d'envoi n'ouvrirait rien, et un geste qui ne fait rien ne se
    /// pose pas (loi 4).
    var offersTextStickers: Bool {
        onSendTextSticker != nil && hasText && !isEditMode
    }

    @ViewBuilder
    var actionButton: some View {
        let isReady = (effectiveIsRecording || hasContent) && !externalIsSending && !characterBudget.blocksSend

        ZStack {
            sendButton
                .opacity(isReady ? 1.0 : 0)
                .allowsHitTesting(isReady)
                .transition(.composerTourbillon)
        }
        .frame(width: Self.sendSlotWidth, height: 44)
        .meeshyMotion(.rise, value: hasContent)
    }

    // ========================================================================
    // MARK: - Envoi d'un cadre à mots (#5326)
    // ========================================================================

    /// **Le texte part DESSINÉ dans le cadre, et le champ se vide.**
    ///
    /// L'usage est noté ici, au moment de l'envoi, dans le MÊME magasin que la
    /// palette (`StickerUsageStore.noteUse`) : c'est ce qui met ce cadre en
    /// tête de la feuille au prochain appui long (`ComposerTextStickerChoice`).
    ///
    /// Le champ se vide SANS attendre l'hôte : contrairement à `handleSend`,
    /// rien ici ne peut être refusé plus loin — le texte est déjà rendu dans
    /// une image, et la même trimmed-string part au même instant. Le
    /// `textBinding` est poussé d'abord pour que l'hôte ne relise pas un
    /// brouillon que la barre vient d'effacer.
    func sendTextSticker(_ template: StickerTemplate) {
        let mots = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !mots.isEmpty, let envoi = onSendTextSticker else { return }
        onAnyInteraction?()
        StickerUsageStore.shared.noteUse(.template(template))
        envoi(template, mots)
        text = ""
        textBinding?.wrappedValue = ""
        textAnalyzer.reset()
        if let id = storyId {
            onSaveDraft?(id, "", [])
        }
        HapticFeedback.light()
    }

    // ========================================================================
    // MARK: - Emojis de repli de la bande (loi 9)
    // ========================================================================

    /// Quand le texte n'appelle aucun emoji, la bande unique sert les plus
    /// récents, sourcés par le même historique que les réactions rapides.
    private static let quickSendDefaultEmojis = ["😂", "❤️", "👍", "😮", "😢", "🔥"]

    var quickSendEmojis: [String] {
        RecentEmojiHistory.row(history: RecentEmojiStore.load(), defaults: Self.quickSendDefaultEmojis)
    }

    // See UniversalComposerBar+Recording.swift for textInputField

    // ========================================================================
    // MARK: - Send Button
    // ========================================================================

    var sendButton: some View {
        let editColors = [MeeshyColors.warning, MeeshyColors.warning.opacity(0.75)]
        // Le bouton d'envoi porte l'accent de la CONVERSATION (ou du post /
        // de la story qui héberge le composer), miroir exact du bouton
        // « Écrire » de la variante minimisée. `editColors` reste sémantique.
        let sendColors = [servedAccent, servedSecondary]
        let colors = isEditMode ? editColors : sendColors
        let icon = isEditMode ? "checkmark" : "paperplane.fill"

        // L'envoi part AU TOUCHER (#21691) : l'envoi optimiste n'attend plus la
        // fin d'un rebond — le disque qui part ne se voyait de toute façon pas,
        // le champ se vidant au même instant. Parité avec le web (`composer.tsx`).
        return Button {
            handleSend()
        } label: {
            ZStack {
                Circle()
                    .fill(
                        LinearGradient(
                            colors: colors,
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                    .frame(width: 44, height: 44)
                    .shadow(color: colors[0].opacity(0.4), radius: 8, x: 0, y: 4)

                Image(systemName: icon)
                    .font(.callout.weight(.semibold))
                    .foregroundStyle(Color.white)
                    .rotationEffect(isEditMode ? .zero : .degrees(45))
                    .offset(
                        x: isEditMode ? 0 : -1,
                        y: isEditMode ? 0 : 1
                    )
            }
        }
        .frame(width: 44, height: 44)
        // Les cadres à mots de #5326, à un appui long du bouton d'envoi
        // (directive porteur 2026-09-25). En `simultaneousGesture` : enchaîné
        // avec `.onLongPressGesture`, il mangerait le tap sur certaines
        // versions d'iOS — le geste le plus fréquent paierait pour le plus rare.
        .simultaneousGesture(
            LongPressGesture(minimumDuration: 0.45).onEnded { _ in
                guard offersTextStickers else { return }
                HapticFeedback.medium()
                showTextStickerSheet = true
            }
        )
        .accessibilityAction(named: Text(String(localized: "composer.textSticker.browse",
                                                defaultValue: "Choisir un autre cadre",
                                                bundle: .main))) {
            guard offersTextStickers else { return }
            showTextStickerSheet = true
        }
        .accessibilityLabel(isEditMode
            ? String(localized: "composer.send.editLabel", defaultValue: "Enregistrer les modifications", bundle: .main)
            : String(localized: "composer.send.label", defaultValue: "Envoyer le message", bundle: .main))
        .accessibilityIdentifier(MeeshyA11yID.composerSend)
    }

    // ========================================================================
    // MARK: - Send Logic
    // ========================================================================

    func handleSend() {
        guard !characterBudget.blocksSend else { return HapticFeedback.error() } // #22490 : la frappe continue, rien ne part
        onAnyInteraction?()
        RecentEmojiStore.record(RecentEmojiHistory.emojis(in: text))

        if let onCustomSend {
            onCustomSend()
            // **Le champ ressuscitait son texte juste après l'envoi** (#5961).
            //
            // `text` est un `@State` LOCAL, poussé vers `textBinding` par un
            // `.adaptiveOnChange(of: text)` — donc APRÈS ce tour de run loop.
            // `onCustomSend()` vient de rendre la main : l'hôte a vidé SA
            // source (`composerText.text = ""`), et la synchro différée y
            // re-pousserait l'ancien `text`. Le texte réapparaît, l'auteur tape
            // la suite, et l'envoi suivant emporte tout — un message par
            // accumulation.
            //
            // **On ALIGNE, on ne vide pas.** Vider inconditionnellement
            // perdrait la saisie quand l'hôte REFUSE l'envoi — une édition
            // qu'il garde pour correction. La barre ne suit qu'une décision
            // déjà prise : si l'hôte a vidé sa source, elle s'aligne.
            if ComposerSendAlignment.shouldClearLocalText(hostText: textBinding?.wrappedValue,
                                                          localText: text) {
                text = ""
                textAnalyzer.reset()
            }
            HapticFeedback.light()
            return
        }

        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty || !allAttachments.isEmpty else { return }

        if let onSendMessage = onSendMessage {
            onSendMessage(trimmed, allAttachments, currentLanguage)
        }

        if let onSend = onSend, !trimmed.isEmpty {
            onSend(trimmed)
        }

        text = ""
        attachments.removeAll()
        isFocused = false
        textAnalyzer.reset()
        if let id = storyId {
            onSaveDraft?(id, "", [])
        }
        HapticFeedback.light()
    }

    // ========================================================================
    // MARK: - Helpers
    // ========================================================================

    var mutedColor: Color {
        style == .dark ? .white.opacity(0.5) : theme.textMuted
    }

    /// Notify parent that composer has content requiring timer pause (text, attachments, or recording).
    func notifyContentChange() {
        onHasContentChange?(hasText || !attachments.isEmpty || effectiveIsRecording)
    }

    // ========================================================================
    // MARK: - Language detection
    // ========================================================================

    /// Propagate the detected language (or an explicit user override) to
    /// `currentLanguage` and notify the parent. Called in real-time as
    /// `TextAnalyzer.language` updates — restores the « detection visible
    /// before the 18-word lock » behaviour that was previously gated on
    /// `isLanguageLocked` alone.
    ///
    /// - Parameter force: skip the confidence floor (used when the analyzer
    ///   transitions to locked or the user picks a language explicitly).
    func applyDetectedLanguage(force: Bool = false) {
        let resolution = ComposerLanguageResolver.resolve(
            current: currentLanguage,
            override: textAnalyzer.languageOverride?.code,
            detected: textAnalyzer.language?.code,
            confidence: textAnalyzer.languageConfidence,
            force: force
        )
        guard let next = resolution else { return }
        currentLanguage = next
        onLanguageChange?(next)
    }

    // ========================================================================
    // MARK: - Minimize / Expand Logic
    // ========================================================================

    func expandComposer() {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            isMinimized = false
        }
        // Show keyboard after a short delay. The attachment carousel and the
        // keyboard are now mutually exclusive surfaces, so expanding goes
        // straight to the keyboard — the user opens the carousel via (+).
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            isFocused = true
        }
        onExpand?()
    }

    // MARK: - Focus the text field (bring the keyboard back)

    /// Brings the system keyboard back, dismissing the attachment carousel if it
    /// was open. Wired to a tap on the text field so the user can always summon
    /// the keyboard by tapping where they type — even mid-carousel.
    func focusTextField() {
        if showAttachOptions {
            meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                showAttachOptions = false
            }
        }
        if !isFocused {
            isFocused = true
        }
    }
}
