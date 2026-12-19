import SwiftUI
import MeeshySDK
import MeeshyUI
import AVFoundation
import CoreLocation
import Combine

// MARK: - Extracted from UniversalComposerBar.swift

// ============================================================================
// MARK: - Recording Views & Logic
// ============================================================================

extension UniversalComposerBar {

    // MARK: - Text Input Field (shown when not recording)

    var textInputField: some View {
        let accent = servedAccent
        // #7667 — une protection armée teinte la capsule ENTIÈRE, au repos
        // comme au focus, et dans le style sombre aussi : c'est l'état qu'on
        // doit lire d'un coup d'œil avant d'envoyer.
        let protection = dominantProtection
        let fieldTint: Color? = protection.map { $0.tint.opacity(isDark ? 0.35 : 0.25) }
        let borderDefault: [Color] = protection.map { [$0.tint.opacity(0.55), $0.tint.opacity(0.4)] }
            ?? [Color.clear, Color.clear]
        let borderFocused: [Color] = protection.map { [$0.tint.opacity(0.8), $0.tint.opacity(0.6)] }
            ?? [accent.opacity(0.55), MeeshyColors.indigo600.opacity(0.45)]

        // La ligne décide (#24353) : le micro puis la baguette au début du champ, au palier court (#24651).
        let placement = linePlacement
        return HStack(alignment: .bottom, spacing: 0) {
            // Sa cible de 44 pt déborde du champ sans le grandir, comme celle du (@).
            // Le premier disque s'écarte du bord du champ (#24699).
            if placement.mic || placement.wand == .field {
                HStack(spacing: 0) {
                    if placement.mic { ComposerMicHoldDoor(tint: iconTint, onStart: startRecording).meeshyPopTransition() }
                    if placement.wand == .field { wandButton.padding(.vertical, -(MeeshyControlSize.tapTarget - ComposerBarMetrics.controlSide) / 2).meeshyPopTransition() }
                }
                .padding(.leading, ComposerBarMetrics.fieldStartDoorPadding)
            }

            // Panneau ouvert, le champ n'a pas le focus : toucher le TEXTE rend le clavier, les portes restent à elles.
            fieldTextArea(leadingDoor: placement.wand == .field || placement.mic)
                .overlay {
                    if showAttachOptions {
                        Color.clear
                            .contentShape(Rectangle())
                            .onTapGesture { focusTextField() }
                    }
                }

            // (@) puis la photo ou la langue, en COLONNE du champ (loi 10, A1). Plus de porte emoji (#24592) :
            // la rangée d'emojis naît du texte tapé ou du clavier emoji.
            ComposerFieldTrailingDoors(offersMentions: placement.mention == .field, accent: servedAccent,
                                       mostActive: mostActiveMentions, onMention: { text = ComposerMentionTrigger.opening(text); focusTextField() }) { fieldEnd }
        }
        .meeshyMotion(.rise, value: placement)
        .preference(key: ComposerPendingContentKey.self,
                    value: ComposerOneLineLayout.pending(hasContent: hasContent, recording: effectiveIsRecording, replying: replyBanner != nil))
        .frame(minHeight: ComposerBarMetrics.fieldMinHeight)
        .adaptiveLiquidGlass(in: Self.fieldShape, tint: fieldTint)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(ComposerFieldCapsule.accessibilityID)
        .overlay(
            Self.fieldShape
                .stroke(
                    focusBounce ?
                    LinearGradient(colors: borderFocused, startPoint: .leading, endPoint: .trailing) :
                        LinearGradient(colors: borderDefault, startPoint: .leading, endPoint: .trailing),
                    lineWidth: focusBounce ? 1.5 : 1
                )
                .allowsHitTesting(false)
        )
        // La vague de frappe — une loi, deux hôtes (`TypingWave`, #8288).
        .typingWave(typeWave, reduceMotion: reduceMotion)
        .scaleEffect(focusBounce ? 1.02 : 1.0)
    }

    /// Le texte et son placeholder ; panneau ouvert, le champ sans focus.
    private func fieldTextArea(leadingDoor: Bool) -> some View {
        ZStack(alignment: .leading) {
            if text.isEmpty {
                Text(fieldPlaceholder)
                    .font(MeeshyFont.relative(ComposerBarMetrics.placeholderSize))
                    .lineLimit(1)
                    .foregroundColor(placeholderColor)
                    .padding(.leading, leadingDoor ? 2 : 16)
                    .padding(.trailing, MeeshySpacing.xs)
            }

            // La sélection est lue dès iOS 18 pour la barre de format (#7849, `UniversalComposerBar+Format.swift`).
            composerTextFieldBase
                .background { composerPasteInterceptor }.background(ComposerKeyboardStickerReader(acceptsKeyboardStickers: stickerDrawer != nil) { ComposerKeyboardStickers.deliver($0, to: stickerDrawer) })
                // Le menu de la sélection s'ouvre SOUS elle et porte Gras · Italique · Souligné · Barré (#25020).
                .background(ComposerSelectionMenu())
                .focused($isFocused)
                .foregroundColor(textColor)
                .padding(.leading, leadingDoor ? 2 : 16)
                .padding(.trailing, MeeshySpacing.xs)
                .lineLimit(textLineRange)
                .font(MeeshyFont.relative(ComposerBarMetrics.textSize * MessageTextScale.factor(pendingEffects.wrappedValue.flags.textScaleStep))) // #23152
                // Retour ENVOIE, toujours, à l'accent de la conversation (retour porteur 10) ; un texte multi-lignes passe par le collage.
                .submitLabel(.send)
                .tint(servedAccent)
                // Pour les versions qui l'honorent ; `submitOnReturn` couvre les autres, `handleSend` est idempotent.
                .onSubmit { handleSend() }
                // Clavier MATÉRIEL (iPad) : Maj+Retour / Option+Retour passe à la ligne (iOS 17+, `onKeyPress` ;
                // iOS 16 garde la règle du texte seule).
                .modifier(HardwareReturnModifiers { literalNewlinePending = true })
                .modifier(PublishesComposerSend(send: handleSend))
                .accessibilityLabel(String(localized: "a11y.composer.textField", defaultValue: "Champ de message", bundle: .main))
                .accessibilityValue(text.isEmpty ? fieldPlaceholder : text)
                .accessibilityHint(dominantProtection?.accessibilityState ?? "")
                .accessibilityIdentifier(MeeshyA11yID.composerTextField)
                .adaptiveOnChange(of: text) { oldValue, newValue in submitOnReturn(previous: oldValue, current: newValue) }
        }
        .modifier(ComposerFieldLineBox())
    }

    /// La touche Retour d'un champ à axe vertical INSÈRE selon la version d'iOS : la règle lit le texte lui-même.
    private func submitOnReturn(previous oldValue: String, current newValue: String) {
        // La règle refuse un collage multi-lignes, dont l'envoi serait irréversible.
        let literal = literalNewlinePending
        literalNewlinePending = false
        guard ComposerReturnKey.submits(previous: oldValue, current: newValue, literalNewline: literal) else { return }
        // Poussé à l'hôte AVANT l'envoi : `onCustomSend` lit sa source tout de suite, la synchro est différée (#5961).
        let sansRetour = ComposerReturnKey.stripped(newValue)
        text = sansRetour
        textBinding?.wrappedValue = sansRetour
        handleSend()
        // Le champ vaut ce que dit CELUI QUI A ENVOYÉ : l'hôte s'il tient l'envoi (#5326), la barre sinon (#9311).
        text = ComposerFieldAfterSend.resolve(local: text,
                                              host: textBinding?.wrappedValue,
                                              sender: .init(hasCustomSend: onCustomSend != nil))
    }

    // MARK: - La bande du vocal (#24360)

    /// Le spectre d'un bord à l'autre et le compteur par-dessus, dans la bande au-dessus du champ (I1, I2, #24717) ; ■ joint l'audio (I7).
    var voiceBand: some View {
        ComposerVoiceBand(duration: effectiveDuration, limit: recordingLimit, levels: externalAudioLevels,
                          textColor: textColor, reduceMotion: reduceMotion, onStop: stopRecordingToAttachment)
    }

    /// Le champ dit « Écrire… » pendant la prise : on y écrit en parlant (I4).
    var fieldPlaceholder: String {
        effectiveIsRecording
            ? String(localized: "composer.recording.placeholder", defaultValue: "Écrire…", bundle: .main)
            : resolvedPlaceholder
    }

    // MARK: - Recording Logic

    /// **Démarrer — la prise appartient au parent.**
    ///
    /// Il n'y a plus de « chemin interne ». Celui qui vivait ici n'enregistrait
    /// rien : un `Timer` qui incrémentait un compteur, puis une pièce jointe
    /// `voice` et une URL fabriquée depuis l'horloge. Voir le doc-comment des
    /// quatre relais sur `UniversalComposerBar` (#4560).
    func startRecording() {
        onAnyInteraction?()
        onStartRecording()
        HapticFeedback.medium()
    }

    /// Arrêter et poser l'audio dans le tiroir — le contrôle `[stop]`. Ce qui
    /// est posé est ce que le PARENT a enregistré ; la barre ne fabrique aucune
    /// pièce jointe.
    func stopRecordingToAttachment() {
        onAnyInteraction?()
        onStopRecordingToAttachment()
        HapticFeedback.light()
    }

    /// Arrêter et envoyer tout de suite : relâcher le micro, ou Envoyer pendant la prise. Le texte part AVEC
    /// l'audio et les images (I8) : il est poussé à l'hôte avant l'envoi, et le champ suit ce que l'hôte a vidé.
    func sendRecording() {
        onAnyInteraction?()
        textBinding?.wrappedValue = text
        onSendRecording()
        if ComposerSendAlignment.shouldClearLocalText(hostText: textBinding?.wrappedValue, localText: text) {
            text = ""
            textAnalyzer.reset()
        }
        HapticFeedback.medium()
    }

    /// Annuler — l'audio est jeté, aucune pièce jointe n'est créée.
    func cancelRecording() {
        onAnyInteraction?()
        onCancelRecording()
    }

    /// **Arrêt FORCÉ, au changement de story.**
    ///
    /// Elle ne consultait aucun relais et faisait le travail interne
    /// elle-même — donc, sous délégation, elle jetait la prise du parent en
    /// silence tout en croyant « toujours sauver le vocal ». Elle pose
    /// désormais l'audio comme le contrôle `[stop]`, ce que son nom promet.
    func forceStopRecording() {
        guard effectiveIsRecording else { return }
        onStopRecordingToAttachment()
    }

    // MARK: - Déplier puis démarrer

    func expandAndStartRecording() {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            isMinimized = false
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            startRecording()
        }
        onExpand?()
    }
}

/// Le témoin d'une prise vocale : le point rouge et la durée, puis, sous un
/// plafond (#21184), une jauge qui passe à l'orange avec « encore N s » sur les
/// dix dernières secondes, annoncées par une vibration légère.
struct ComposerRecordingTimer: View {
    let duration: TimeInterval
    let limit: TimeInterval?
    let isRecording: Bool
    let timerColor: Color
    /// Le grand minuteur de la plaque d'enregistrement (#21961).
    var isProminent: Bool = false
    /// Faux quand l'hôte porte déjà le point (le grand point clignotant de la bande) : un seul témoin rouge.
    var showsDot: Bool = true
    /// Faux quand l'hôte étire la jauge sur toute la pastille (`ComposerVoiceProgress`).
    var showsGauge: Bool = true

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var countdown: CaptureCountdown { .of(elapsed: duration, limit: limit) }

    private var dotOpacity: Double {
        reduceMotion ? 1 : (duration.truncatingRemainder(dividingBy: 1) < 0.5 ? 1 : 0.3)
    }

    var body: some View {
        HStack(spacing: MeeshySpacing.xs) {
            if showsDot {
                Circle()
                    .fill(MeeshyColors.error)
                    .frame(width: isProminent ? 10 : 6, height: isProminent ? 10 : 6)
                    .opacity(dotOpacity)
                    .animation(reduceMotion ? nil : .easeInOut(duration: 0.5).repeatForever(autoreverses: true),
                               value: isRecording)
            }
            VStack(alignment: isProminent ? .leading : .trailing, spacing: 2) {
                Text(MediaFormat.duration(duration))
                    .font(.system(isProminent ? .title2 : .footnote, design: .monospaced).weight(isProminent ? .bold : .semibold))
                    .foregroundColor(timerColor)
                    .contentTransition(.numericText())
                    .meeshyMotion(.rise, value: duration)
                if let remaining = countdown.remainingSeconds {
                    Text(Self.remainingLabel(remaining))
                        .font(.system(.caption2, design: .monospaced).weight(.semibold))
                        .foregroundStyle(MeeshyColors.warning)
                }
                if limit != nil, showsGauge { gauge }
            }
        }
        .frame(minWidth: 54, alignment: isProminent ? .leading : .trailing)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(String(localized: "composer.recording.inProgress", defaultValue: "Enregistrement en cours", bundle: .main))
        .accessibilityValue(spokenValue)
        .accessibilityAddTraits(.updatesFrequently)
        .adaptiveOnChange(of: countdown.isClosing) { _, closing in
            if closing { HapticFeedback.light() }
        }
    }

    private var gauge: some View {
        Capsule(style: .continuous)
            .fill(timerColor.opacity(0.2))
            .frame(width: 44, height: 3)
            .overlay(alignment: .leading) {
                Capsule(style: .continuous)
                    .fill(countdown.isClosing ? MeeshyColors.warning : timerColor)
                    .frame(width: 44 * CaptureCountdown.fraction(elapsed: duration, limit: limit), height: 3)
            }
            .accessibilityHidden(true)
    }

    private var spokenValue: String {
        let elapsed = MediaFormat.duration(duration, style: .spoken)
        guard let remaining = countdown.remainingSeconds else { return elapsed }
        return elapsed + ", " + Self.remainingSpoken(remaining)
    }

    static func remainingLabel(_ seconds: Int, bundle: Bundle = .main, locale: Locale = .current) -> String {
        String(format: String(localized: "capture.countdown.remaining", defaultValue: "encore %lld s",
                              bundle: bundle, locale: locale), locale: locale, seconds)
    }

    static func remainingSpoken(_ seconds: Int, bundle: Bundle = .main, locale: Locale = .current) -> String {
        String(format: String(localized: "capture.countdown.remaining.spoken", defaultValue: "encore %lld secondes",
                              bundle: bundle, locale: locale), locale: locale, seconds)
    }
}
