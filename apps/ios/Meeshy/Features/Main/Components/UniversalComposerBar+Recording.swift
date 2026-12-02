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

        return HStack(spacing: 0) {
            // Mic button inside field (left) — hidden when focused
            if resolvedShowVoice && !isFocused {
                Button {
                    onAnyInteraction?()
                    HapticFeedback.light()
                    startRecording()
                } label: {
                    Image(systemName: "mic.fill")
                        .font(.callout.weight(.medium))
                        .foregroundColor(iconTint)
                        .frame(width: QuickEmojiExpansion.micFloor, height: QuickEmojiExpansion.micFloor)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel(String(localized: "composer.a11y.startRecording", defaultValue: "Enregistrer un message vocal", bundle: .main))
                .transition(.scale.combined(with: .opacity))
            }

            ZStack(alignment: .leading) {
                if text.isEmpty {
                    Text(resolvedPlaceholder)
                        .lineLimit(1)
                        .foregroundColor(placeholderColor)
                        .padding(.leading, (resolvedShowVoice && !isFocused) ? 2 : 16)
                }

                // La sélection est lue à partir d'iOS 18 pour la barre de
                // format (#7849, `UniversalComposerBar+Format.swift`).
                composerTextFieldBase
                    .background { composerPasteInterceptor }
                    .focused($isFocused)
                    .foregroundColor(textColor)
                    .padding(.leading, (resolvedShowVoice && !isFocused) ? 2 : 16)
                    .padding(.trailing, MeeshySpacing.lg)
                    .padding(.vertical, MeeshySpacing.md)
                    .lineLimit(1...5)
                    .font(.callout)
                    // **La touche RETOUR ENVOIE, et elle porte l'accent**
                    //
                    // `.submitLabel(.send)` remplace « retour » par « envoi » et
                    // fait peindre au système sa touche PROÉMINENTE — celle qui
                    // prend la couleur de teinte plutôt que le gris des autres.
                    // `.tint` la fixe à l'accent de la conversation, le MÊME que
                    // le bouton d'envoi rond douze points plus loin : deux
                    // chemins vers le même geste ne doivent pas avoir deux
                    // couleurs.
                    // AU-DELÀ DE SEPT MOTS, la touche PASSE À LA LIGNE (#6537).
                    // Le libellé suit la fonction : annoncer « envoi » sur une
                    // touche qui insère un retour mentirait, et c'est le genre
                    // de mensonge qu'on ne remarque qu'après avoir perdu un
                    // paragraphe.
                    .submitLabel(ComposerActionSlot.exceedsTextStickerLimit(text) ? .return : .send)
                    .tint(servedAccent)
                    // `.onSubmit` est posé POUR les versions qui l'honorent sur
                    // un champ à axe vertical ; il ne suffit pas, et la règle
                    // ci-dessous dit pourquoi. Les deux chemins mènent au même
                    // `handleSend`, qui est idempotent sur un texte vide.
                    .onSubmit {
                        // Rien à envoyer au-delà de la borne : la touche y est
                        // un saut de ligne, et `onSubmit` ne doit pas la doubler.
                        guard !ComposerActionSlot.exceedsTextStickerLimit(text) else { return }
                        handleSend()
                    }
                    // Clavier MATÉRIEL (iPad) : Maj+Retour / Option+Retour passe à la ligne (iOS 17+, `onKeyPress` ;
                    // iOS 16 garde la règle du texte seule).
                    .modifier(HardwareReturnModifiers { literalNewlinePending = true })
                    .modifier(PublishesComposerSend(send: handleSend))
                    .accessibilityLabel(String(localized: "a11y.composer.textField", defaultValue: "Champ de message", bundle: .main))
                    .accessibilityValue(text.isEmpty ? resolvedPlaceholder : text)
                    .accessibilityHint(protection?.accessibilityState ?? "")
                    .accessibilityIdentifier(MeeshyA11yID.composerTextField)
                    .adaptiveOnChange(of: text) { oldValue, newValue in
                        // **Le saut de ligne qu'un doigt vient d'insérer** — sur
                        // un `TextField(axis: .vertical)`, la touche Retour
                        // INSÈRE au lieu de soumettre, et ce comportement varie
                        // avec la version d'iOS sur la plage servie (16 → 26).
                        // La règle regarde ce que le champ observe toujours :
                        // son propre texte. Elle refuse un collage
                        // multi-lignes, dont l'envoi serait irréversible.
                        // La BORNE se lit sur le texte d'AVANT la frappe : celui
                        // d'après porte déjà le saut de ligne que la touche vient
                        // d'insérer, et un retour ne fait pas un mot de plus —
                        // mais lire `oldValue` dit sans ambiguïté ce que l'auteur
                        // avait sous les yeux en appuyant (#6537).
                        let passeALaLigne = ComposerActionSlot.exceedsTextStickerLimit(oldValue)
                        let literal = literalNewlinePending
                        literalNewlinePending = false
                        if !passeALaLigne, ComposerReturnKey.submits(previous: oldValue, current: newValue, literalNewline: literal) {
                            // Le texte SANS son saut de ligne est poussé à
                            // l'hôte AVANT l'envoi : `onCustomSend` lit la
                            // source de l'hôte SYNCHRONEMENT, alors que la
                            // synchro `text` → `textBinding` est différée d'un
                            // tour de rendu — sans ça, l'hôte enverrait le
                            // texte d'AVANT la frappe (même écart que
                            // `sendQuickEmoji`).
                            let sansRetour = ComposerReturnKey.stripped(newValue)
                            text = sansRetour
                            textBinding?.wrappedValue = sansRetour
                            handleSend()
                            // Et le champ vaut ensuite ce que dit CELUI QUI A
                            // ENVOYÉ : l'hôte s'il tient l'envoi (`onCustomSend`,
                            // vidé ou refusé — #5326), la barre sinon — la source
                            // d'un hôte `onSendMessage:` n'est jamais vidée et
                            // ressusciterait le texte envoyé (#9311).
                            text = ComposerFieldAfterSend.resolve(local: text,
                                                                  host: textBinding?.wrappedValue,
                                                                  sender: .init(hasCustomSend: onCustomSend != nil))
                            return
                        }
                        if let maxLen = resolvedMaxLength, newValue.count > maxLen {
                            text = String(newValue.prefix(maxLen))
                        }
                    }
            }
        }
        .animation(.spring(response: 0.3, dampingFraction: 0.7), value: isFocused)
        .frame(minHeight: 44)
        .adaptiveLiquidGlass(in: Self.fieldShape, tint: fieldTint)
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

    // MARK: - Recording Bar (full-width iMessage-style pill)
    //
    // When recording starts, this thin unified pill replaces the entire composer row:
    //   [ X ]  ░▅▂▇▃█▅▂▆▄▃▇▅▂▆▇▃▅▄  • 0:12  [ ↑ ]
    //  cancel        live waveform       timer  send
    //
    // Reference: iOS 17+ iMessage voice message UI.

    var recordingBar: some View {
        let isDark = style == .dark
        let timerColor = isDark ? Color.white : theme.textPrimary
        let waveformColor = isDark ? "FFFFFF" : servedAccentHex
        let canSend = effectiveDuration >= Self.minimumSendableDuration

        return HStack(spacing: MeeshySpacing.smPlus) {
            // Cancel (X) button — discards the recording without sending.
            // Hit area expanded to 44x44pt per Apple HIG while keeping the
            // visible pill at 32pt.
            Button {
                HapticFeedback.light()
                cancelRecording()
            } label: {
                ZStack {
                    Circle()
                        .fill(MeeshyColors.errorStrong.opacity(0.14))
                        .frame(width: 32, height: 32)
                    Image(systemName: "xmark")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(MeeshyColors.errorStrong)
                }
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
            }
            .accessibilityLabel(String(localized: "composer.recording.cancel", defaultValue: "Annuler l'enregistrement", bundle: .main))
            .accessibilityHint(String(localized: "composer.recording.cancel.hint", defaultValue: "Supprime le message vocal en cours", bundle: .main))

            // Live waveform — fills available horizontal space.
            // Marked accessibilityHidden: purely decorative, timer conveys state.
            waveformStrip(color: waveformColor)
                .frame(maxWidth: .infinity)
                .frame(height: 28)
                .accessibilityHidden(true)

            ComposerRecordingTimer(duration: effectiveDuration, limit: recordingLimit,
                                   isRecording: effectiveIsRecording, timerColor: timerColor)

            // Stop → attachments button — stops recording and drops the audio
            // into the composer's attachment tray, editable before sending.
            // Disabled below the minimum duration like the send button.
            Button {
                guard canSend else {
                    HapticFeedback.error()
                    return
                }
                HapticFeedback.medium()
                stopRecordingToAttachment()
            } label: {
                ZStack {
                    Circle()
                        .fill(isDark
                            ? Color.white.opacity(0.14)
                            : servedAccent.opacity(0.12))
                        .frame(width: 32, height: 32)
                    Image(systemName: "stop.fill")
                        .font(.caption2.weight(.bold))
                        .foregroundColor(isDark ? .white : servedAccent)
                }
                .opacity(canSend ? 1 : 0.4)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
            }
            .animation(.easeInOut(duration: 0.2), value: canSend)
            .accessibilityLabel(String(localized: "composer.recording.stopAndAttach", defaultValue: "Arrêter et ajouter aux pièces jointes", bundle: .main))
            .accessibilityHint(String(localized: "composer.recording.stopAndAttach.hint", defaultValue: "Place le message vocal dans les pièces jointes pour l'éditer avant l'envoi", bundle: .main))

            // Send button — stops recording and sends the message immediately
            // (raw, no preview). Disabled below the minimum duration to prevent
            // accidental unusably-short voice messages.
            Button {
                guard canSend else {
                    HapticFeedback.error()
                    return
                }
                HapticFeedback.medium()
                sendRecording()
            } label: {
                ZStack {
                    Circle()
                        .fill(
                            LinearGradient(
                                colors: [servedAccent, servedSecondary],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            )
                        )
                        .frame(width: 32, height: 32)
                        .shadow(
                            color: servedAccent.opacity(canSend ? 0.4 : 0),
                            radius: 6, y: 2
                        )
                    Image(systemName: "arrow.up")
                        .font(.subheadline.weight(.bold))
                        .foregroundStyle(Color.white)
                }
                .opacity(canSend ? 1 : 0.4)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
            }
            .animation(.easeInOut(duration: 0.2), value: canSend)
            .accessibilityLabel(String(localized: "composer.recording.send", defaultValue: "Envoyer le message vocal", bundle: .main))
            .accessibilityHint(canSend
                ? "Termine et envoie l'enregistrement"
                : "Maintenez encore pour atteindre la duree minimum")
        }
        .padding(.horizontal, MeeshySpacing.xsPlus)
        .padding(.vertical, MeeshySpacing.xs)
        .frame(minHeight: 44)
        .adaptiveLiquidGlass(in: Self.fieldShape, tint: MeeshyColors.error.opacity(0.12))
    }

    // MARK: - Waveform strip used inside the recording bar

    private func waveformStrip(color colorHex: String) -> some View {
        let barWidth: CGFloat = 2.5
        let barSpacing: CGFloat = 2.5
        let barGradient: [Color] = [
            Color(hex: colorHex).opacity(0.95),
            Color(hex: colorHex).opacity(0.55)
        ]
        let barAnimation: Animation? = reduceMotion
            ? nil
            : .spring(response: 0.08, dampingFraction: 0.6)

        return GeometryReader { geo in
            let availableWidth = geo.size.width
            let barCount = max(1, Int(availableWidth / (barWidth + barSpacing)))
            HStack(spacing: barSpacing) {
                if let levels = externalAudioLevels, !levels.isEmpty {
                    // Linearly interpolate the sampled levels across the full
                    // bar count so the waveform reads as a single continuous
                    // curve (no tiled repetition). Left = oldest, right = newest.
                    ForEach(0..<barCount, id: \.self) { i in
                        let level = interpolatedLevel(at: i, barCount: barCount, levels: levels)
                        RoundedRectangle(cornerRadius: 1.25)
                            .fill(LinearGradient(colors: barGradient, startPoint: .top, endPoint: .bottom))
                            .frame(width: barWidth, height: effectiveIsRecording ? 3 + 22 * level : 3)
                            .animation(barAnimation, value: level)
                    }
                } else {
                    ForEach(0..<barCount, id: \.self) { i in
                        ComposerWaveformBar(index: i, isRecording: effectiveIsRecording, accentColor: colorHex)
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
        }
    }

    /// Linear interpolation of audio `levels` onto `barCount` evenly-spaced points.
    /// Returns a smooth curve with no tiling artifacts even when `barCount > levels.count`.
    private func interpolatedLevel(at index: Int, barCount: Int, levels: [CGFloat]) -> CGFloat {
        guard levels.count > 1, barCount > 1 else { return levels.first ?? 0 }
        let position = CGFloat(index) * CGFloat(levels.count - 1) / CGFloat(barCount - 1)
        let lowIndex = Int(position.rounded(.down))
        let highIndex = min(lowIndex + 1, levels.count - 1)
        let t = position - CGFloat(lowIndex)
        return levels[lowIndex] * (1 - t) + levels[highIndex] * t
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

    /// Arrêter et envoyer tout de suite — le contrôle `[↑]`. Ni aperçu, ni
    /// éditeur.
    func sendRecording() {
        onAnyInteraction?()
        onSendRecording()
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
        withAnimation(.spring(response: 0.35, dampingFraction: 0.8)) {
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

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var countdown: CaptureCountdown { .of(elapsed: duration, limit: limit) }

    private var dotOpacity: Double {
        reduceMotion ? 1 : (duration.truncatingRemainder(dividingBy: 1) < 0.5 ? 1 : 0.3)
    }

    var body: some View {
        HStack(spacing: MeeshySpacing.xs) {
            Circle()
                .fill(MeeshyColors.error)
                .frame(width: 6, height: 6)
                .opacity(dotOpacity)
                .animation(reduceMotion ? nil : .easeInOut(duration: 0.5).repeatForever(autoreverses: true),
                           value: isRecording)
            VStack(alignment: .trailing, spacing: 2) {
                Text(MediaFormat.duration(duration))
                    .font(.system(.footnote, design: .monospaced).weight(.semibold))
                    .foregroundColor(timerColor)
                    .contentTransition(.numericText())
                    .animation(.spring(response: 0.3), value: duration)
                if let remaining = countdown.remainingSeconds {
                    Text(Self.remainingLabel(remaining))
                        .font(.system(.caption2, design: .monospaced).weight(.semibold))
                        .foregroundStyle(MeeshyColors.warning)
                }
                if limit != nil { gauge }
            }
        }
        .frame(minWidth: 54, alignment: .trailing)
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
