import SwiftUI
import MeeshySDK
import MeeshyUI

// La barre sur une ligne (#24353) et sa baguette (#24355) : ce que la barre lit des deux lois.
extension UniversalComposerBar {

    var lineOffer: ComposerOneLineLayout.Offer {
        .init(voice: resolvedShowVoice, effects: wandOffer.offersAnything, emoji: true,
              mentions: mentionSource != nil, camera: resolvedOnCamera != nil, language: true)
    }

    var linePlacement: ComposerOneLineLayout.Placement {
        ComposerOneLineLayout.placement(.init(
            stage: oneLine.stage, fieldFocused: isFocused, wordCount: ComposerOneLineLayout.wordCount(text),
            recording: effectiveIsRecording, audioAttached: hostHoldsVoice || allAttachments.contains { $0.type == .voice },
            hasText: hasText, editing: isEditMode, offer: lineOffer))
    }

    var wandOffer: ComposerWandMenu.Offer {
        .init(ephemeral: !resolvedHideEphemeral, blur: !hideBlur, viewOnce: !resolvedHideViewOnce,
              appearance: !resolvedHideEffects, continuous: !resolvedHideEffects || resolvedShowPermanentEffects)
    }

    var wand: ComposerWandChoice {
        .init(effects: pendingEffects, blur: isBlurEnabled, viewOnce: isViewOnceEnabled, ephemeral: ephemeralChoice,
              imposed: imposedProtection, scope: wandScope)
    }

    @ViewBuilder
    var wandButton: some View {
        let wand = wand
        ComposerWandButton(count: wand.combo.count, tint: iconTint, isOpen: oneLine.wandOpen,
                           onTap: toggleWandMenu, onReapply: wand.recents.first.map { combo in { onAnyInteraction?(); wand.apply(combo) } })
    }

    @ViewBuilder
    var wandMenu: some View {
        if let page = oneLine.wandPage {
            let wand = wand
            VStack(spacing: MeeshySpacing.xs) {
                if ComposerWandMenu.showsOptionsBar(menuOpen: true, current: wand.combo) { ephemeralDurationPicker }
                ComposerWandMenuPanel(page: page, rows: ComposerWandMenu.rows(page: page, current: wand.combo, recents: wand.recents, offer: wandOffer),
                                      tint: servedAccent, muted: mutedColor, surface: railSurface, onRow: handleWandRow)
            }
        }
    }

    func toggleWandMenu() {
        onAnyInteraction?()
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { oneLine.wandPage = oneLine.wandOpen ? nil : .root }
    }

    func handleWandRow(_ row: ComposerWandMenu.Row) {
        HapticFeedback.light()
        onAnyInteraction?()
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { oneLine.wandPage = wand.handle(row, page: oneLine.wandPage) }
    }

    /// La fin du champ : la photo sans focus, la langue avec le focus (A2, A3), rien au-delà (A4, B3).
    @ViewBuilder
    var fieldEnd: some View {
        switch linePlacement.fieldEnd {
        case .photo:
            // Pendant une prise, la caméra prendrait le micro : la photo vient de la photothèque (I5).
            if ComposerVoiceBandLaw.photoDoor(recording: effectiveIsRecording) == .library, let library = onPhotoLibrary {
                ComposerCameraDoorButton(tint: iconTint, onInteraction: onAnyInteraction, onCamera: library, onLongPress: library, symbol: "photo",
                                         label: String(localized: "composer.recording.addImage", defaultValue: "Ajouter une image", bundle: .main))
            } else if let openCamera = resolvedOnCamera {
                ComposerCameraDoorButton(tint: iconTint, onInteraction: onAnyInteraction, onCamera: openCamera, onLongPress: onPhotoLibrary)
            }
        case .language: languageSelectorPill
        case .none: EmptyView()
        }
    }

    /// L'emoji du champ : toucher pose la rangée d'emojis, l'appui long ouvre le panneau en grand (F1, F2).
    var emojiDoor: some View {
        ComposerHoldButton(label: String(localized: "composer.emoji.door", defaultValue: "Emojis", bundle: .main),
                           holdName: String(localized: "composer.emoji.large", defaultValue: "Ouvrir les emojis en grand", bundle: .main),
                           onTap: { meeshyWithMotion(.rise, reduceMotion: reduceMotion) { oneLine.emojiRail.toggle() } },
                           onHold: openLargeEmojis) {
            ComposerGlassDoorGlyph(symbol: "face.smiling", tint: iconTint, width: ComposerBarMetrics.fieldDoorWidth)
        }
        .padding(.vertical, -7)
    }

    /// Le panneau d'emojis en grand ; sans onglet emoji, la feuille de stickers de l'hôte (loi 1, #22113).
    func openLargeEmojis() {
        onAnyInteraction?()
        guard resolvedShowAttachment, drawerOffer.emoji else { resolvedOnStickerPicker?(); return }
        drawerSelection = .emojis(keeping: drawerSelection)
        if !showAttachOptions { showAttachmentCarousel(true) }
    }

    /// L'appui long sur (+) ouvre la caméra, directement (G5) ; VoiceOver l'a en action nommée.
    var plusHold: ComposerHoldGesture {
        ComposerHoldGesture(name: String(localized: "composer.attach.camera", defaultValue: "Caméra", bundle: .main),
                            onBegan: { oneLine.plusHeld = false },
                            onHold: resolvedOnCamera.map { open in { oneLine.plusHeld = true; onAnyInteraction?(); open() } })
    }

    /// Le glissé vers le bas réduit la barre, là où l'hôte sait la replier (D1, D2, D4).
    var reduceSwipe: ComposerReduceSwipeModifier {
        ComposerReduceSwipeModifier(progress: $oneLine.reduceProgress, onReduce: resolvedFoldControl.map { fold in
            { for step in ComposerFoldTap.steps(panelOpen: showAttachOptions) { step == .closePanel ? closeAttachMenu() : fold.action() } }
        })
    }

    /// L'appui long sur (@) : le pseudo choisi s'écrit au curseur (F5).
    var mostActiveMentions: ComposerMostActiveMentions? {
        guard let source = mentionSource, let load = source.mostActive else { return nil }
        return ComposerMostActiveMentions(load: load) { candidate in
            let caret = ComposerCaretInsertion.caret(in: text, selection: formatSelectionStorage, selectedText: selectionText)
            insertAtCaret(ComposerMostActiveMention.insertion(username: candidate.username,
                                                              after: ComposerMostActiveMention.character(before: caret?.start, in: text)))
            source.controller.noteMention(candidate)
        }
    }

    /// Ce qui monte au-dessus de (+) quand le texte grandit (B2, B3).
    @ViewBuilder
    var aboveAddColumn: some View {
        ForEach(linePlacement.aboveAdd, id: \.self) { item in
            switch item {
            case .mention:
                ComposerMentionDoor(accent: servedAccent, mostActive: mostActiveMentions) { text = ComposerMentionTrigger.opening(text); focusTextField() }
            case .wand: wandButton
            }
        }
    }
}
