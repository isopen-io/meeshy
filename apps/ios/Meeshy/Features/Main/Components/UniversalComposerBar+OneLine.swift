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
            recording: effectiveIsRecording, audioAttached: allAttachments.contains { $0.type == .voice },
            hasText: hasText, offer: lineOffer))
    }

    var wandOffer: ComposerWandMenu.Offer {
        .init(ephemeral: !resolvedHideEphemeral, blur: !hideBlur, viewOnce: !resolvedHideViewOnce,
              appearance: !resolvedHideEffects, continuous: !resolvedHideEffects || resolvedShowPermanentEffects)
    }

    var wandCombo: ComposerWandMenu.Combo {
        let flags = pendingEffects.wrappedValue.flags
            .union(isBlurEnabled.wrappedValue ? .blurred : [])
            .union(isViewOnceEnabled.wrappedValue ? .viewOnce : [])
        return .init(flags: flags, ephemeral: ephemeralChoice.wrappedValue)
    }

    var wandRecents: [ComposerWandMenu.Combo] {
        wandScope.map { ComposerWandRecentsStore().recents(scope: $0) } ?? []
    }

    @ViewBuilder
    var wandButton: some View {
        let last = wandRecents.first
        ComposerWandButton(count: wandCombo.count, tint: iconTint, isOpen: oneLine.wandOpen,
                           onTap: toggleWandMenu, onReapply: last.map { combo in { applyWand(combo) } })
    }

    @ViewBuilder
    var wandMenu: some View {
        if let page = oneLine.wandPage {
            VStack(spacing: MeeshySpacing.xs) {
                if ComposerWandMenu.showsOptionsBar(menuOpen: true, current: wandCombo) { ephemeralDurationPicker }
                ComposerWandMenuPanel(page: page, rows: ComposerWandMenu.rows(page: page, current: wandCombo, recents: wandRecents, offer: wandOffer),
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
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            switch row {
            case .header: break
            case .toggle(let effect, _): applyWand(ComposerWandMenu.toggling(effect, in: wandCombo, defaultEphemeral: ComposerWandMenu.defaultEphemeral))
            case .submenu(let page, _): oneLine.wandPage = page
            case .back: oneLine.wandPage = .root
            case .recent(let combo): applyWand(combo); oneLine.wandPage = nil
            case .clearAll: applyWand(.init(flags: [], ephemeral: nil)); oneLine.wandPage = nil
            }
        }
    }

    /// Pose une combinaison sur la barre ; une protection imposée par le message cité reste en place.
    func applyWand(_ combo: ComposerWandMenu.Combo) {
        onAnyInteraction?()
        if imposedProtection.ephemeral == nil { ephemeralChoice.wrappedValue = combo.ephemeralChoice }
        if !imposedProtection.blurred { isBlurEnabled.wrappedValue = combo.effectFlags.contains(.blurred) }
        isViewOnceEnabled.wrappedValue = combo.effectFlags.contains(.viewOnce)
        pendingEffects.wrappedValue.flags = ComposerWandMenu.messageFlags(applying: combo, over: pendingEffects.wrappedValue.flags)
    }

    func recordWandCombo() {
        guard let wandScope else { return }
        ComposerWandRecentsStore().record(wandCombo, scope: wandScope)
    }

    /// La fin du champ : la photo sans focus, la langue avec le focus (A2, A3), rien au-delà (A4, B3).
    @ViewBuilder
    var fieldEnd: some View {
        switch linePlacement.fieldEnd {
        case .photo:
            if let openCamera = resolvedOnCamera {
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
            ComposerGlassDoorGlyph(symbol: "face.smiling", tint: iconTint)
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

    /// Le glissé vers le bas réduit la barre, là où l'hôte sait la replier (D1, D2, D4).
    var reduceSwipe: ComposerReduceSwipeModifier {
        ComposerReduceSwipeModifier(progress: $oneLine.reduceProgress, onReduce: resolvedFoldControl.map { fold in
            { for step in ComposerFoldTap.steps(panelOpen: showAttachOptions) { step == .closePanel ? closeAttachMenu() : fold.action() } }
        })
    }

    /// Ce qui monte au-dessus de (+) quand le texte grandit (B2, B3).
    @ViewBuilder
    var aboveAddColumn: some View {
        ForEach(linePlacement.aboveAdd, id: \.self) { item in
            switch item {
            case .mention:
                ComposerMentionDoor(accent: servedAccent) { text = ComposerMentionTrigger.opening(text); focusTextField() }
            case .wand: wandButton
            }
        }
    }
}
