import SwiftUI
import MeeshyUI
import AVFoundation
import Combine
import MeeshySDK

// MARK: - Extracted from UniversalComposerBar.swift

// ============================================================================
// MARK: - Disposition & Corps
// ============================================================================
//
// Découpage mécanique du fichier (#4104, budget 800–1100 lignes/fichier) —
// porte la disposition de la barre : le corps (`body`), le bouton flottant
// minimisé, le composer déployé et son fond. Aucun changement de
// comportement, seulement un déplacement de lignes.

extension UniversalComposerBar {

    // MARK: - Body

    var body: some View {
        Group {
            if isMinimized {
                ComposerMinimizedButton(
                    showsVoice: resolvedShowVoice, isDark: style == .dark, mutedColor: theme.textMuted,
                    accent: servedAccent, secondary: servedSecondary,
                    onVoice: { expandAndStartRecording() }, onWrite: { expandComposer() })
                    .meeshyPopTransition(scale: 0.6)
            } else {
                expandedComposer
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .meeshyMotion(.rise, value: isMinimized)
        .modifier(bottomClearance)
        // Cible de dépôt sur le conteneur externe : couvre toute la bande
        // (champ, barre d'outils, bandeaux édition/réponse, tiroir
        // d'attachements). Voir UniversalComposerBar+Drop.swift.
        .modifier(ComposerDropTargetModifier(accentColor: servedAccentHex, onIngest: onIngest))
        .onAppear {
            isMinimized = startMinimized
            ownKeyboard.adopt(host: hostKeyboard)
        }
        // Le fil cache le panneau comme le clavier (`KeyboardFirstScrollGate`).
        .adaptiveOnChange(of: showAttachOptions) { _, open in ComposerAddPanelPresence.announce(isOpen: open) }
        .onReceive(NotificationCenter.default.publisher(for: ComposerAddPanelPresence.close)) { _ in
            if showAttachOptions { closeAttachMenu() }
        }
        .onDisappear { if showAttachOptions { ComposerAddPanelPresence.announce(isOpen: false) } }
        // La prise vocale appartient au parent, qui possède son `AVAudioRecorder` (#4560).
    }

    /// Clavier fermé, au moins un bouton d'air sous la barre (#11565).
    private var bottomClearance: ComposerBottomClearanceModifier {
        ComposerBottomClearanceModifier(
            ownBottomPadding: isMinimized ? MeeshySpacing.md : MeeshySpacing.xs, safeAreaBottom: hostInsets.bottom,
            windowHeight: hostWindowHeight, inputSurfaceShown: !isMinimized && (isFocused || showAttachOptions))
    }

    // MARK: - Expanded Composer

    /// La plaque d'enregistrement (#21961) ou [ (+) ] [ champ ] [ micro / envoi ] ;
    /// la zone de maintien survit à la plaque qui remplace la rangée.
    private var composerRow: some View {
        ZStack(alignment: .bottom) {
            if effectiveIsRecording {
                recordingPlate
            } else {
                // Gras, italique, souligné, barré (#7849, iOS 18+) : la colonne
                // pose la barre de format AU-DESSUS de la rangée.
                VStack(spacing: 0) {
                    if showsFormatBar {
                        ComposerFormatBar(accent: servedAccent, onFormat: applyEmphasis)
                            .padding(.horizontal, MeeshySpacing.md)
                            .padding(.top, MeeshySpacing.xsPlus)
                            .transition(.opacity.combined(with: .move(edge: .bottom)))
                    }
                    HStack(alignment: .bottom, spacing: MeeshySpacing.md) {
                        if resolvedShowAttachment {
                            attachButton
                        }

                        // Center: text field. While the carousel is up, an overlay intercepts taps to bring
                        // the keyboard back (the field isn't focused then). When the keyboard is already up
                        // there is no overlay, so the TextField keeps its native tap-to-place-cursor behaviour.
                        textInputField
                            .overlay(alignment: .bottomTrailing) { // (@) en verre, par-dessus un texte long (#22484)
                                if mentionSource != nil { ComposerMentionDoor(accent: servedAccent) { text = ComposerMentionTrigger.opening(text); focusTextField() } }
                            }
                            .overlay {
                                if showAttachOptions {
                                    Color.clear
                                        .contentShape(Rectangle())
                                        .onTapGesture { focusTextField() }
                                }
                            }

                        // Loi 11 : le sticker posé à droite, seul — Retour envoie (retour porteur 10) ; clavier absent, l'envoi (#23001).
                        let sticker = shownSticker
                        let trailing = ComposerTrailingSlot.items(isRecording: effectiveIsRecording, hasSticker: sticker != nil,
                                                                  isEditing: isEditMode && hasText, keyboardShown: isFocused, hasContent: hasContent,
                                                                  pageSendsItself: drawerSelection.showsPageSendingItself(isOpen: showAttachOptions, offer: drawerOffer, servesInline: drawerPages != nil))
                        if let sticker, trailing.contains(.sticker) {
                            ComposerSuggestedStickerButton(pick: sticker, onOpen: openStickerDrawer,
                                                           onTextStickers: offersTextStickers ? { showTextStickerSheet = true } : nil)
                        }
                        if trailing.contains(.saveEdit) {
                            ComposerSaveEditButton(tint: servedAccent, isEnabled: !characterBudget.blocksSend,
                                                   action: handleSend)
                        }
                        if trailing.contains(.send) {
                            ComposerRowSendButton(tint: servedAccent, pending: plusCount, isEnabled: !characterBudget.blocksSend) { handleSend(); closeAttachMenu() }
                        }
                    }
                    .meeshyMotion(.rise, value: shownSticker?.sticker.id)
                    // Le sticker suit le texte quand la frappe marque une pause (retour porteur 13) ; l'offre et
                    // les récents comptent aussi dans la clé, sinon un sticker périmé resterait posé.
                    .task(id: stickerKey) {
                        if let delay = ComposerStickerSuggestion.delay(for: text) {
                            do { try await Task.sleep(for: delay) } catch { return }
                        }
                        stickerPick = stickerSuggestion
                    }
                    .padding(.horizontal, MeeshySpacing.md)
                    .padding(.vertical, MeeshySpacing.smPlus)
                }
                .transition(.opacity)
            }
        }
        .modifier(ComposerRecordingHoldArea(isRecording: effectiveIsRecording, recordedDuration: effectiveDuration,
                                            onStart: startRecording, onCancel: cancelRecording, onSend: sendRecording))
    }

    /// La barre au-dessus du panneau — zone d'attachement, bande, outils,
    /// champ —, MESURÉE : la grande hauteur du panneau la laisse visible (#22694).
    private var composerChrome: some View {
        VStack(spacing: 0) {
            // Ce qui accompagne le message — réponse, édition, pièces
            // jointes, presse-papiers — vit DANS le verre (#8417).
            panelHeader

            // **Une seule bande au-dessus de la rangée d'outils** (#22692) : les options ouvertes d'un outil, les
            // mentions (#22484), le détail d'une protection (#22489), les emojis
            // du texte (#22483) — une chose à la fois, rien quand (+) s'ouvre ni pendant une prise (loi 5).
            ComposerFieldBand(text: text, reading: textReading, fallbackEmojis: quickSendEmojis, armed: armedProtections, reduceMotion: reduceMotion,
                              recording: effectiveIsRecording, panelOpen: showAttachOptions, optionsOpen: toolOptionsOpen,
                              mentions: mentionSource, emojisAtRest: emojiBandAtRest, engaged: isFocused || hasText,
                              onInsertEmoji: insertAtCaret) { toolOptions }

            if !effectiveIsRecording {
                topToolbar
                    .padding(.horizontal, MeeshySpacing.sm)
                    .padding(.top, MeeshySpacing.xsPlus)
                    .padding(.bottom, MeeshySpacing.xxs)
                    .transition(.opacity.combined(with: .move(edge: .top)))
            }

            // Pendant la prise, la barre d'outils s'efface ; un hôte qui le
            // demande garde son ⌄ seul, tout à droite (#9893).
            if let fold = resolvedFoldControl,
               ComposerFoldPlacement.rowDuringRecording(isRecording: effectiveIsRecording,
                                                        survivesRecording: fold.survivesRecording) {
                HStack {
                    Spacer(minLength: 0)
                    foldButton(fold)
                }
                .padding(.horizontal, MeeshySpacing.sm)
                .padding(.top, MeeshySpacing.xsPlus)
                .transition(.opacity)
            }

            composerRow
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { composerChromeHeight = $0 }
    }

    private var expandedComposer: some View {
        VStack(spacing: 0) {
            composerChrome

            // Attachment carousel — slides up in the keyboard's place when
            // the (+) toggle is active. Sized to the last known keyboard
            // height so swapping keyboard <-> carousel keeps the input row
            // perfectly still.
            if showAttachOptions && !effectiveIsRecording {
                let detents = attachmentPanelDetents
                attachmentCarouselPanel
                    .modifier(ComposerPanelKeyboardSizedFrame(keyboard: ownKeyboard.observer(host: hostKeyboard), drag: panelDrag, detent: panelDetent,
                                                              detents: detents, libraryExpansion: libraryExpansionHeight(in: detents), yields: panelYieldsToHost,
                                                              fieldFocused: panelFieldFocused, safeAreaBottom: hostInsets.bottom))
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .adaptiveLiquidGlass(in: Self.panelShape, tint: panelGlassTint)
        .padding(.horizontal, MeeshySpacing.sm)
        .padding(.bottom, MeeshySpacing.xs)
        .meeshyMotion(.rise, value: showEphemeralPicker)
        .meeshyMotion(.rise, value: dominantProtection)
        .meeshyMotion(.rise, value: showPermanentEffectsPicker)
        .meeshyMotion(.rise, value: showEffectsPanel)
        .meeshyMotion(.rise, value: showAttachOptions)
        .meeshyMotion(.rise, value: allAttachments.count)
        .meeshyMotion(.rise, value: effectiveIsRecording)
        .adaptiveOnChange(of: attachments.count) { _, _ in notifyContentChange() }
        .adaptiveOnChange(of: effectiveIsRecording) { _, _ in notifyContentChange() }
        .adaptiveOnChange(of: showAttachOptions) { _, open in onAttachmentsVisibilityChange?(open) }
        .onAppear {
            currentLanguage = selectedLanguage
            if let id = storyId, let draft = getDraft?(id) {
                text = draft.text
                attachments = draft.attachments
            }
        }
        .adaptiveOnChange(of: selectedLanguage) { _, newValue in
            currentLanguage = newValue
        }
        .adaptiveOnChange(of: storyId) { oldId, newId in
            if let oldId {
                if effectiveIsRecording { forceStopRecording() }
                onSaveDraft?(oldId, text, attachments)
            }
            if let newId, let draft = getDraft?(newId) {
                text = draft.text
                attachments = draft.attachments
            } else {
                text = ""
                attachments = []
            }
            showAttachOptions = false
            isFocused = false
            textAnalyzer.reset()
            notifyContentChange()
        }
        .modifier(ComposerBarTriggers(focus: focusTrigger, attachments: attachmentsTrigger, onFocus: { isFocused = true },
                                      onAttachments: { if resolvedShowAttachment { showAttachmentCarousel(true) } }))
        .adaptiveOnChange(of: isFocused) { _, focused in
            meeshyWithMotion(.morph, reduceMotion: reduceMotion) {
                focusBounce = focused
            }
            if focused {
                onAnyInteraction?()
            }
            if focused && showAttachOptions {
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                    showAttachOptions = false
                }
            }
            onFocusChange?(focused)
        }
        .modifier(ComposerLanguageDetectionTriggers(confidence: textAnalyzer.languageConfidence,
                                                    override: textAnalyzer.languageOverride?.code,
                                                    apply: applyDetectedLanguage))
        .adaptiveOnChange(of: text) { oldValue, newValue in
            caretFollowsWrite(newValue)
            onAnyInteraction?()
            notifyContentChange()
            textAnalyzer.analyze(text: newValue)
            // Texte vidé : on retombe sur le défaut (« fr ») pour que la
            // prochaine frappe parte d'un état propre. **Sauf** si la
            // langue a été choisie à la main (override) — dans ce cas on
            // respecte le choix utilisateur même quand le champ se vide,
            // sinon le pill afficherait EN (override) mais on enverrait FR.
            if newValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
               textAnalyzer.languageOverride == nil {
                let defaultLanguage = DefaultComposerLanguage.resolve()
                if currentLanguage != defaultLanguage {
                    currentLanguage = defaultLanguage
                    onLanguageChange?(defaultLanguage)
                }
            }
            onTextChange?(newValue)
            if let binding = textBinding, binding.wrappedValue != newValue {
                binding.wrappedValue = newValue
            }
            if isFocused && !typeWave {
                typeWave = true
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                    typeWave = false
                }
            }
            // Collage : fichier `file://` → pièce jointe ; au-delà de la limite → `.txt` (#9037)
            handleClipboardCheck(newValue, previous: oldValue)
        }
        .adaptiveOnChange(of: textBinding?.wrappedValue) { _, newValue in
            guard let newValue, newValue != text else { return }
            text = newValue
        }
        .modifier(ComposerBarSheets(
            languagePicker: $textAnalyzer.showLanguagePicker, textStickers: $showTextStickerSheet, isDark: isDark,
            text: text, accentColor: servedAccentHex, onSendTextSticker: sendTextSticker) { detected in
                textAnalyzer.lockToLanguage(detected)
                currentLanguage = detected.code
                onLanguageChange?(detected.code)
            })
        .adaptiveOnChange(of: injectedEmoji.wrappedValue) { _, emoji in
            if !emoji.isEmpty {
                text += emoji
                DispatchQueue.main.async {
                    injectedEmoji.wrappedValue = ""
                }
            }
        }
    }

    // ========================================================================
    // MARK: - En-tête du verre
    // ========================================================================

    /// **Ce qui accompagne le message vit dans le verre** (#8417, directive
    /// porteur 2026-09-27). Les bandeaux de l'hôte — cartes arrondies du fil
    /// comme bandes plates de la story — prennent la forme d'une carte posée
    /// sur la plaque, avec la marge des rails (#7966).
    @ViewBuilder
    var panelHeader: some View {
        if editBanner != nil || replyBanner != nil {
            VStack(spacing: MeeshySpacing.xsPlus) {
                if let banner = editBanner { banner.clipShape(Self.bannerShape) }
                if let banner = replyBanner { banner.clipShape(Self.bannerShape) }
            }
            .padding(.horizontal, MeeshySpacing.sm)
            .padding(.top, Self.railTopInset)
            .transition(.move(edge: .bottom).combined(with: .opacity))
        }

        // Custom attachments (real thumbnails from parent) or default chips
        if let custom = customAttachmentsPreview {
            custom
                .padding(.horizontal, MeeshySpacing.sm)
                .padding(.top, MeeshySpacing.xs)
                .meeshyPopTransition()
        } else if !allAttachments.isEmpty {
            attachmentsPreview
                .transition(.move(edge: .bottom).combined(with: .opacity))
        }
    }

    /// Un outil a ses options ouvertes dans la bande.
    var toolOptionsOpen: Bool {
        showEphemeralPicker || showEffectsPanel || showPermanentEffectsPicker
    }

    /// Les options des outils — la durée de l'éphémère, les effets d'un
    /// message (#7967), les effets permanents — en petits panneaux dans le
    /// verre, jamais une feuille, avec la marge des rails (#7966).
    @ViewBuilder
    var toolOptions: some View {
        VStack(spacing: 0) {
            if showEphemeralPicker {
                ephemeralDurationPicker
            }
            if showEffectsPanel {
                EffectsPickerView(flags: pendingEffects.flags, accent: servedAccent, muted: mutedColor, surface: railSurface)
                    .padding(.horizontal, MeeshySpacing.sm)
            }
            if showPermanentEffectsPicker {
                permanentEffectsInlinePicker
            }
        }
        .padding(.top, Self.railTopInset)
    }

    static let bannerShape = RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous)

    // ========================================================================
    // MARK: - Panneau de verre
    // ========================================================================

    /// **Toute la barre repose sur UN panneau de verre** (#7884) — réel sur iOS 26, fait maison avant. Il remplace le
    /// fond transparent de #3920 ; les éléments posés dessus (champ, (+),
    /// enregistrement, pastille de langue) sont du verre aussi.
    static let panelShape = RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous)
    static let fieldShape = RoundedRectangle(cornerRadius: MeeshyRadius.xlPlus, style: .continuous)

    /// Une protection armée voile le panneau ENTIER de sa teinte (#7667) :
    /// toute la barre dit l'état, pas seulement la pastille qui l'a allumé.
    var panelGlassTint: Color? {
        dominantProtection.map { $0.panelWash(isDark: isDark) }
    }
}

/// Les deux portes que l'hôte lève de l'extérieur : le focus du champ (`focusTrigger`) et le plateau des
/// pièces jointes (`attachmentsTrigger`). Chacune se remet à `false` dès qu'elle a agi.
struct ComposerBarTriggers: ViewModifier {
    let focus: Binding<Bool>
    let attachments: Binding<Bool>
    let onFocus: () -> Void
    let onAttachments: () -> Void

    func body(content: Content) -> some View {
        content
            .adaptiveOnChange(of: focus.wrappedValue) { _, wanted in
                guard wanted else { return }
                onFocus()
                focus.wrappedValue = false
            }
            .adaptiveOnChange(of: attachments.wrappedValue) { _, wanted in
                guard wanted else { return }
                attachments.wrappedValue = false
                onAttachments()
            }
    }
}

/// **La détection de langue en temps réel** (Prisme Linguistique).
///
/// `TextAnalyzer.performAnalysis` mute `language` ET `languageConfidence` dans
/// le **même** `DispatchQueue.main.async` — observer la confiance seule suffit
/// (elle change toujours en même temps que la langue), sans double-fire de
/// `applyDetectedLanguage` par cycle de détection.
///
/// Adoption au seuil 86 % (`ComposerLanguageResolver.confidenceFloor`). Tant
/// qu'aucune langue n'a atteint 86 %, le pill et la langue envoyée restent sur
/// le défaut « fr ». À 10 mots, le détecteur se verrouille — la dernière langue
/// à ≥ 86 % (ou « fr » si rien) est définitive pour ce message.
///
/// Override manuel (menu) : prioritaire, propagé immédiatement (`force`)
/// quelle que soit la confiance.
struct ComposerLanguageDetectionTriggers: ViewModifier {
    let confidence: Double
    let override: String?
    let apply: (Bool) -> Void

    func body(content: Content) -> some View {
        content
            .adaptiveOnChange(of: confidence) { _, _ in apply(false) }
            .adaptiveOnChange(of: override) { _, _ in apply(true) }
    }
}
