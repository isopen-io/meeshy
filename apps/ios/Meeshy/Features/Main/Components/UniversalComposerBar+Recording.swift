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
                .meeshyPopTransition()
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
                    .lineLimit(textLineRange)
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
        .meeshyMotion(.rise, value: isFocused)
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

    // MARK: - La plaque d'enregistrement (#21961)
    //
    // Pendant la prise, toute la plaque est l'enregistreur : grand minuteur,
    // onde pleine largeur, puis annuler · garder · envoyer.

    var recordingPlate: some View {
        ComposerRecordingPlate(
            duration: effectiveDuration,
            limit: recordingLimit,
            isRecording: effectiveIsRecording,
            levels: externalAudioLevels,
            isDark: style == .dark,
            accent: servedAccent,
            secondary: servedSecondary,
            accentHex: servedAccentHex,
            textColor: style == .dark ? Color.white : theme.textPrimary,
            reduceMotion: reduceMotion,
            onCancel: cancelRecording,
            onKeep: stopRecordingToAttachment,
            onSend: sendRecording
        )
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

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var countdown: CaptureCountdown { .of(elapsed: duration, limit: limit) }

    private var dotOpacity: Double {
        reduceMotion ? 1 : (duration.truncatingRemainder(dividingBy: 1) < 0.5 ? 1 : 0.3)
    }

    var body: some View {
        HStack(spacing: MeeshySpacing.xs) {
            Circle()
                .fill(MeeshyColors.error)
                .frame(width: isProminent ? 10 : 6, height: isProminent ? 10 : 6)
                .opacity(dotOpacity)
                .animation(reduceMotion ? nil : .easeInOut(duration: 0.5).repeatForever(autoreverses: true),
                           value: isRecording)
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
                if limit != nil { gauge }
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
