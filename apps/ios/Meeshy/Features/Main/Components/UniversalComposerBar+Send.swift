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
// porte l'acte d'envoi et ce qui l'entoure : cadres à mots, emojis de repli
// de la bande, logique d'envoi,
// détection de langue en temps réel, et l'expansion/mise au focus du
// champ. Aucun changement de comportement, seulement un déplacement de
// lignes.

extension UniversalComposerBar {

    // ========================================================================
    // MARK: - Plus de bouton d'envoi (retour porteur 10)
    // ========================================================================
    //
    // La touche Retour du clavier ENVOIE, toujours (`ComposerReturnKey`) : la
    // barre ne porte plus de bouton d'envoi. À droite du champ ne reste que le
    // sticker suggéré (loi 11).

    /// **L'hôte sait envoyer un cadre à mots** — sans lui, l'appui long du
    /// sticker suggéré n'ouvrirait rien, et un geste qui ne fait rien ne se
    /// pose pas (loi 4).
    var offersTextStickers: Bool {
        onSendTextSticker != nil && hasText && !isEditMode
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

    // ========================================================================
    // MARK: - Send Logic
    // ========================================================================

    func handleSend() {
        guard !characterBudget.blocksSend else { return HapticFeedback.error() } // #22490 : la frappe continue, rien ne part
        // Pendant une prise, Envoyer (ou Retour) emporte l'audio, les images et le texte ENSEMBLE (I8).
        // Sous la durée minimale, rien ne part et la prise continue (I11).
        guard !effectiveIsRecording else {
            return ComposerVoiceBandLaw.outlasts(duration: effectiveDuration) ? sendRecording() : HapticFeedback.error()
        }
        onAnyInteraction?()
        RecentEmojiStore.record(RecentEmojiHistory.emojis(in: text))
        wand.record()
        oneLine.ephemeralRail = false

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
        ComposerFieldAfterSend.align(textBinding, to: text)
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

    // MARK: - L'envoi à droite du champ

    /// Ce que montre la droite du champ (loi 11, retours porteur 10 et 26) : le sticker, ou l'envoi clavier caché.
    var trailingItems: [ComposerTrailingSlot.Item] {
        ComposerTrailingSlot.items(isRecording: effectiveIsRecording, hasSticker: shownSticker != nil || linePlacement.stickerOnRight,
                                   isEditing: isEditMode && hasText, canSend: effectiveIsRecording
                                       ? ComposerVoiceBandLaw.sendsWhileRecording(hasText: hasText, pieces: allAttachments.count + hostAttachmentCount)
                                       : hasContent)
    }

    /// Le ↑ est l'unique envoi, panneau ouvert compris : parti, il referme le panneau comme le faisait son verbe.
    func sendFromTrailingSlot() {
        let panelWasOpen = showAttachOptions
        handleSend()
        if panelWasOpen { closeAttachMenu() }
    }

    // MARK: - Focus the text field (bring the keyboard back)

    /// Brings the system keyboard back, dismissing the attachment carousel if it
    /// was open. Wired to a tap on the text field so the user can always summon
    /// the keyboard by tapping where they type — even mid-carousel.
    func focusTextField() {
        guard !showAttachOptions else { return handPanelToKeyboard() }
        if !isFocused {
            isFocused = true
        }
    }
}
