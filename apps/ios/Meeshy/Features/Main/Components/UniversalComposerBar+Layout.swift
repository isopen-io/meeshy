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
        .modifier(ComposerPanelKeyboardEvents(
            holdsSpace: ComposerPanelArrival.holdsKeyboardSpace(open: showAttachOptions, fieldFocused: panelFieldFocused, margin: keyboardMargin),
            yieldsToHost: panelYieldsToHost, onWillShow: { panelKeyboard.keyboardWillShow(rising: { meeshyWithMotion(.rise, reduceMotion: reduceMotion) { panelFades = true } }) { setPanel(open: false, arrival: $0) } },
            onDidShow: keyboardArrivesForPanel))
        .onReceive(NotificationCenter.default.publisher(for: ComposerAddPanelPresence.close)) { _ in
            if showAttachOptions { closeAttachMenu() }
        }
        .onDisappear { if showAttachOptions { ComposerAddPanelPresence.announce(isOpen: false) } }
        // La prise vocale appartient au parent, qui possède son `AVAudioRecorder` (#4560) ; la barre la voit
        // basculer et en joue les deux voix, quel que soit le chemin qui la démarre ou l'arrête (#25289).
        .recordingHaptics(isRecording: effectiveIsRecording)
    }

    /// Clavier fermé, au moins un bouton d'air sous la barre (#11565).
    private var bottomClearance: ComposerBottomClearanceModifier {
        ComposerBottomClearanceModifier(
            ownBottomPadding: isMinimized ? MeeshySpacing.md : MeeshySpacing.xs, safeAreaBottom: hostInsets.bottom,
            windowHeight: hostWindowHeight, inputSurfaceShown: !isMinimized && (isFocused || showAttachOptions))
    }

    // MARK: - Expanded Composer

    /// [ (+) ] [ champ ] [ sticker / envoi ] ; pendant une prise la rangée RESTE (#24360) : (+) reste (+), Envoyer paraît (#24927),
    /// on écrit, et la zone de maintien garde le doigt posé sur le micro. Tant que le doigt tient, UNE plaque
    /// couvre la bande d'onde et la rangée ; verrouillée ou relâchée, la prise les rend (#24624, #24717).
    private var composerRow: some View {
        ZStack(alignment: .bottom) {
            // Gras, italique, souligné, barré vivent dans le menu système de la sélection (#25078).
            VStack(spacing: 0) {
                // Une prise y pose son onde (I1, I2) ; pendant le maintien, la plaque la couvre avec la rangée (#24717).
                if effectiveIsRecording { voiceBand }
                HStack(alignment: .bottom, spacing: ComposerBarMetrics.rowSpacing) {
                    // Ce qui monte quand le texte grandit, au-dessus de (+) (B2, B3) ; glisser (+) vers le bas réduit (D1),
                    // et (+) seul, jamais le sticker ni Envoyer (#24546).
                    VStack(spacing: MeeshySpacing.xs) {
                        aboveAddColumn.modifier(ComposerFloatingGlass())
                        // (+) reste (+) pendant la prise : le ■ du spectre l'arrête déjà (#24927).
                        if resolvedShowAttachment { attachButton.modifier(plusHold).modifier(reduceSwipe) }
                    }.padding(.bottom, focusLift).padding(.trailing, ComposerBarMetrics.addFieldGap - ComposerBarMetrics.rowSpacing) // (+) s'écarte du champ (#25491)
                    besideDoor(.leading).padding(.bottom, focusLift) // le micro, à gauche du champ (#25553)
                    // Le champ : texte, puis (@) et (FR) en colonne (loi 10) ; panneau ouvert, toucher le texte rend le clavier.
                    // Sa hauteur dit combien de portes tiennent au-dessus de (+) au focus.
                    textInputField
                        .onGeometryChange(for: Int.self) { ComposerOneLineLayout.aboveAddRoom(fieldHeight: $0.size.height) } action: { oneLine.aboveAddRoom = $0 }.frame(maxWidth: .infinity)
                    besideDoor(.trailing).padding(.bottom, focusLift) // la caméra, à sa droite (#25386)
                    // Loi 11, #23151 et C1 : le sticker à droite, Envoyer dès qu'il y a du contenu, le compteur au-dessus (B4).
                    VStack(spacing: MeeshySpacing.xxs) {
                        ComposerCharacterCounter(budget: characterBudget, mutedColor: mutedColor)
                        ComposerTrailingActions(
                            items: trailingItems, isRecording: effectiveIsRecording, keyboard: ownKeyboard.observer(host: hostKeyboard),
                            sticker: shownSticker, stickerDoor: linePlacement.stickerOnRight, tint: servedAccent, secondary: servedSecondary, isEnabled: !characterBudget.blocksSend, onOpenSticker: { shownSticker == nil ? openLargeEmojis() : openStickerDrawer() }, onLiveStickers: liveStickerOpener,
                            onEmojiRail: { meeshyWithMotion(.rise, reduceMotion: reduceMotion) { oneLine.emojiRail.toggle() } },
                            scalesText: mode?.scalesText ?? !hideEffects, textScale: pendingEffects.flags.textScaleStep, onSend: sendFromTrailingSlot)
                    }.padding(.bottom, focusLift)
                }.meeshyMotion(.morph, value: lineFocused) // le champ grandit au focus (#25933)
                .meeshyMotion(.rise, value: shownSticker?.sticker.id)
                // Le sticker suit le texte à la pause de frappe (retour 13) ; offre et récents comptent dans la clé.
                .task(id: stickerKey) {
                    if let delay = ComposerStickerSuggestion.delay(for: text) {
                        do { try await Task.sleep(for: delay) } catch { return }
                    }
                    stickerPick = stickerSuggestion
                }
                .padding(.horizontal, MeeshySpacing.sm)
                .padding(.vertical, MeeshySpacing.smPlus)
            }
            .modifier(holdCapsuleMorph)
            .transition(.opacity)
        }
        .modifier(ComposerRecordingHoldArea(isRecording: effectiveIsRecording, recordedDuration: effectiveDuration,
                                            onStart: startRecording, onCancel: cancelRecording, onSend: sendRecording))
    }

    /// Le doigt tient le micro : la bande et la rangée deviennent une seule plaque de verre (#24624, #24717).
    private var holdCapsuleMorph: ComposerHoldCapsuleMorph {
        ComposerHoldCapsuleMorph(isRecording: effectiveIsRecording, duration: effectiveDuration, limit: recordingLimit,
                                 levels: externalAudioLevels, accent: style == .dark ? Color.white : servedAccent,
                                 textColor: textColor, mutedColor: mutedColor, reduceMotion: reduceMotion)
    }

    /// La barre au-dessus du panneau — zone d'attachement, bande, outils,
    /// champ —, MESURÉE : la grande hauteur du panneau la laisse visible (#22694).
    private var composerChrome: some View {
        VStack(spacing: 0) {
            // Ce qui accompagne le message — réponse, édition, pièces
            // jointes, presse-papiers — vit DANS le verre (#8417).
            panelHeader

            // **Une seule bande au-dessus de la ligne** (#22692) : les options ouvertes d'un outil, les
            // mentions (#22484), le détail d'une protection (#22489), les emojis
            // du texte (#22483) — une chose à la fois, rien quand (+) s'ouvre.
            ComposerFieldBand(text: text, reading: textReading, fallbackEmojis: quickSendEmojis, armed: armedProtections, effectTint: servedAccent, reduceMotion: reduceMotion,
                              recording: effectiveIsRecording, panelOpen: showAttachOptions, optionsOpen: ephemeralRailOpen,
                              mentions: mentionSource, emojisAtRest: emojiBandAtRest || oneLine.emojiRail, engaged: isFocused || hasText || oneLine.emojiRail, railOpen: oneLine.emojiRail,
                              keyboard: ownKeyboard.observer(host: hostKeyboard),
                              onMoreEmojis: openLargeEmojis, onInsertEmoji: insertAtCaret) {
                ephemeralDurationPicker.padding(.top, Self.railTopInset)
            }

            let survivors = ComposerToolbarRowLaw.survivors( // décision 19, #9893 ; plus de rangée d'outils (A1, #24353)
                recording: effectiveIsRecording, panelOpen: showAttachOptions, hasCounter: false,
                offersFold: resolvedFoldControl != nil, foldSurvivesRecording: resolvedFoldControl?.survivesRecording ?? false,
                foldSurvivesPanel: resolvedFoldControl?.survivesPanel ?? false)
            if !survivors.isEmpty {
                ComposerToolbarSurvivorRow(survivors: survivors, budget: characterBudget, mutedColor: mutedColor) {
                    if let fold = resolvedFoldControl { foldButton(fold) }
                }
                .padding(.horizontal, MeeshySpacing.sm)
                .padding(.top, MeeshySpacing.xsPlus)
                .padding(.bottom, MeeshySpacing.xxs)
                .transition(.opacity)
            }

            composerRow
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { if ConversationHeaderState.hasMoved(from: composerChromeHeight, to: $0) { composerChromeHeight = $0 } }
    }

    private var expandedComposer: some View {
        VStack(spacing: 0) {
            composerChrome.modifier(ComposerWholeGalleryChrome(stage: panelStage, panelOpen: showAttachOptions, measured: composerChromeHeight))

            // Attachment carousel — slides up in the keyboard's place when
            // the (+) toggle is active. Sized to the last known keyboard
            // height so swapping keyboard <-> carousel keeps the input row
            // perfectly still.
            if showAttachOptions && !effectiveIsRecording {
                let detents = attachmentPanelDetents
                attachmentCarouselPanel
                    .modifier(ComposerPanelKeyboardSizedFrame(keyboard: ownKeyboard.observer(host: hostKeyboard), drag: panelDrag, detent: panelDetent,
                                                              detents: detents, libraryExpansion: panelLanding ?? libraryExpansionHeight(in: detents), yields: panelYieldsToHost,
                                                              fieldFocused: panelFieldFocused, safeAreaBottom: hostInsets.bottom))
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .modifier(ComposerPlate(context: plateContext, shape: Self.panelShape, tint: panelGlassTint)) // transparente, sauf sous une bande ou un panneau (#25712)
        .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY } action: { panelKeyboard.probe.observe(barMaxY: $0) }
        .padding(.horizontal, ComposerPanelSpan.horizontalInset(panelOpen: showAttachOptions && !panelFades, resting: MeeshySpacing.sm)) // toute la largeur, #24592
        .padding(.bottom, MeeshySpacing.xs)
        .modifier(ComposerOneLineMotion(state: oneLine))
        .meeshyMotion(.rise, value: dominantProtection)
        .meeshyMotion(.rise, value: ComposerPanelArrival.motionKey(open: showAttachOptions, arrival: panelArrival))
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
        .adaptiveOnChange(of: selectedLanguage) { _, newValue in currentLanguage = newValue }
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
        .adaptiveOnChange(of: isFocused) { _, focused in fieldFocusChanged(focused) }
        .modifier(ComposerLanguageDetectionTriggers(confidence: textAnalyzer.languageConfidence,
                                                    override: textAnalyzer.languageOverride?.code, analyzer: textAnalyzer,
                                                    editedLanguage: isEditMode ? selectedLanguage : nil, apply: applyDetectedLanguage))
        .adaptiveOnChange(of: text) { oldValue, newValue in
            caretFollowsWrite(newValue)
            oneLine.stage = ComposerOneLineLayout.stage(of: newValue, previous: oneLine.stage)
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
            onTextChange?(text)
            ComposerFieldAfterSend.align(textBinding, to: text)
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
            languagePicker: $textAnalyzer.showLanguagePicker, liveStickers: $liveStickerRequest, isDark: isDark,
            text: text, accentColor: servedAccentHex, onSendTextSticker: sendTextSticker) { detected in
                textAnalyzer.lockToLanguage(detected)
                currentLanguage = detected.code
                onLanguageChange?(detected.code)
            })
        .adaptiveOnChange(of: injectedEmoji.wrappedValue) { _, emoji in
            if !emoji.isEmpty {
                text += emoji
                DispatchQueue.main.async { injectedEmoji.wrappedValue = "" }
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

    static let bannerShape = RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous)

    // ========================================================================
    // MARK: - Panneau de verre
    // ========================================================================

    /// **Ce qui s'ouvre avec la barre repose sur UN panneau de verre** (#7884, #25712) — réel sur iOS 26, fait maison avant. Il remplace le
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
///
/// **En modification (#24359, H2)**, la langue est celle du MESSAGE, posée par
/// l'hôte : le détecteur y est verrouillé, sans quoi relire le texte d'origine
/// la remplacerait. L'auteur la change par la pastille, qui reste offerte ;
/// l'édition terminée, le détecteur repart de zéro sur le brouillon.
struct ComposerLanguageDetectionTriggers: ViewModifier {
    let confidence: Double
    let override: String?
    let analyzer: TextAnalyzer
    let editedLanguage: String?
    let apply: (Bool) -> Void

    func body(content: Content) -> some View {
        content
            .adaptiveOnChange(of: confidence) { _, _ in apply(false) }
            .adaptiveOnChange(of: override) { _, _ in apply(true) }
            .adaptiveOnChange(of: editedLanguage) { _, language in
                guard let language else { analyzer.reset(); return }
                if let detected = DetectedLanguage.find(code: language) { analyzer.lockToLanguage(detected) }
            }
    }
}
