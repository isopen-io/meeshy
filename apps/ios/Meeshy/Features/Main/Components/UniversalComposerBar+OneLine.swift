import SwiftUI
import MeeshySDK
import MeeshyUI

// La barre sur une ligne (#24353) et sa baguette (#24355) : ce que la barre lit des deux lois.
extension UniversalComposerBar {

    var lineOffer: ComposerOneLineLayout.Offer {
        .init(voice: resolvedShowVoice, effects: wandOffer.offersAnything, emoji: true,
              mentions: mentionSource != nil, camera: resolvedOnCamera != nil, language: onLanguageChange != nil)
    }

    /// Ce qui s'ouvre avec la ligne, donc ce qui appelle la plaque (#25712) ; la bande au-dessus se dit elle-même.
    var plateContext: ComposerPlateLaw.Context { .init(recording: effectiveIsRecording, panelOpen: showAttachOptions && !panelFades, quoted: editBanner != nil || replyBanner != nil, attached: customAttachmentsPreview != nil || !allAttachments.isEmpty) }

    var linePlacement: ComposerOneLineLayout.Placement {
        ComposerOneLineLayout.placement(.init(
            stage: oneLine.stage, fieldFocused: lineFocused, wordCount: ComposerOneLineLayout.wordCount(text),
            recording: effectiveIsRecording, audioAttached: hostHoldsVoice || allAttachments.contains { $0.type == .voice },
            hasText: hasText, editing: isEditMode, aboveAddRoom: oneLine.aboveAddRoom, offer: lineOffer))
    }

    var lineFocused: Bool { oneLine.menuFocus.engaged(fieldFocused: isFocused) } // un menu de la ligne garde le focus (#24546)
    var focusLift: CGFloat { ComposerBarMetrics.controlLift(focused: lineFocused) } // les contrôles restent centrés (#25933)

    /// Le rail des durées se montre tant que l'éphémère armé depuis la baguette le reste (#24574) : désarmé
    /// (« Désactivé » ou la baguette), il se retire, et ne revient qu'au prochain armement par la baguette.
    var ephemeralRailOpen: Bool {
        oneLine.ephemeralRail && ephemeralChoice.wrappedValue != nil && !resolvedHideEphemeral
    }

    var wandOffer: ComposerWandMenu.Offer {
        .init(ephemeral: !resolvedHideEphemeral, blur: !hideBlur, viewOnce: !resolvedHideViewOnce,
              appearance: !resolvedHideEffects, continuous: !resolvedHideEffects || resolvedShowPermanentEffects)
    }

    var wand: ComposerWandChoice {
        .init(effects: pendingEffects, blur: isBlurEnabled, viewOnce: isViewOnceEnabled, ephemeral: ephemeralChoice,
              imposed: imposedProtection, scope: wandScope)
    }

    /// La baguette : le menu système, comme la langue (#24546).
    var wandButton: some View {
        let wand = wand
        return ComposerWandMenuButton(
            count: wand.combo.count, accent: servedAccent, tint: iconTint,
            rows: { ComposerWandMenu.rows(page: $0, current: wand.combo, recents: wand.recents, offer: wandOffer) },
            onRow: { row in
                onAnyInteraction?()
                oneLine.ephemeralRail = ComposerWandMenu.ephemeralRail(after: row, wasOpen: oneLine.ephemeralRail)
                wand.handle(row)
            },
            onReapply: wand.recents.first.map { combo in { onAnyInteraction?(); wand.apply(combo) } },
            onPresentationChange: lineMenuPresented)
    }

    /// Une rangée d'un menu de la ligne paraît ou s'en va : le menu garde le focus du champ, et le lui rend
    /// quand plus rien ne se montre.
    func lineMenuPresented(_ open: Bool) {
        guard !open else { return oneLine.menuFocus.rowAppeared(fieldFocused: isFocused) }
        oneLine.menuFocus.rowDisappeared()
        Task { @MainActor in do {
            try await Task.sleep(for: ComposerLineMenuFocus.settle)
            guard oneLine.menuFocus.handsFocusBack else { return }
            focusTextField()
            try await Task.sleep(for: ComposerLineMenuFocus.handBack)
            oneLine.menuFocus.release()
        } catch {} }
    }

    /// Le focus du champ change : le rebond, le panneau qui laisse la place au clavier, l'hôte prévenu ; perdu,
    /// il reste tenu le temps qu'un menu de la ligne le retienne.
    func fieldFocusChanged(_ focused: Bool) {
        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { focusBounce = focused }
        if focused { onAnyInteraction?() }
        if focused && showAttachOptions { panelMeetsFocusedField() }
        onFocusChange?(focused)
        oneLine.menuFocus.focusChanged(focused)
        guard !focused else { return }
        Task { @MainActor in do {
            try await Task.sleep(for: ComposerLineMenuFocus.echo)
            oneLine.menuFocus.echoEnded()
        } catch {} }
    }

    /// La fin du champ : la langue dès la première frappe (A3, #25933), rien au-delà (A4, B3). La caméra est à côté (#25386).
    @ViewBuilder
    var fieldEnd: some View {
        if linePlacement.fieldEnd == .language { languageSelectorPill(onPresentationChange: lineMenuPresented) }
    }

    /// Le micro à gauche du champ, la caméra à sa droite, hors de son verre (#25386, #25553).
    func besideDoor(_ side: HorizontalEdge) -> ComposerFieldSideDoors {
        ComposerFieldSideDoors(placement: linePlacement, recording: effectiveIsRecording, tint: iconTint, onInteraction: onAnyInteraction,
                               onRecord: startRecording, onCamera: resolvedOnCamera, onLibrary: onPhotoLibrary, side: side)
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
        guard ComposerVoiceBandLaw.photoDoor(recording: effectiveIsRecording) == .camera else {
            return .library(onBegan: { oneLine.plusHold.pressBegan() }, onHold: onPhotoLibrary.map { open in { oneLine.plusHold.fire(); onAnyInteraction?(); open() } })
        }
        return ComposerHoldGesture(name: String(localized: "composer.attach.camera", defaultValue: "Caméra", bundle: .main),
                                   onBegan: { oneLine.plusHold.pressBegan() },
                                   onHold: resolvedOnCamera.map { open in { oneLine.plusHold.fire(); onAnyInteraction?(); open() } })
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
                ComposerMentionDoor(accent: servedAccent, mostActive: mostActiveMentions, onMenuPresentation: lineMenuPresented) {
                    text = ComposerMentionTrigger.opening(text); focusTextField()
                }
                .padding(.vertical, -(MeeshyControlSize.tapTarget - ComposerBarMetrics.aboveAddDoorHeight) / 2)
            case .wand:
                wandButton
                    .padding(.vertical, -(MeeshyControlSize.tapTarget - ComposerBarMetrics.aboveAddDoorHeight) / 2)
            }
        }
    }
}
