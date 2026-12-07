import SwiftUI
import MeeshyUI

/// **Pendant une prise vocale, toute la plaque est l'enregistreur** (#21961) :
/// le grand minuteur, l'onde sur toute la largeur, puis les trois issues —
/// annuler, garder (vers les pièces jointes), envoyer. Le doigt posé sur le
/// micro lit la ligne d'aide, qui le suit vers l'annulation ; une prise mains
/// libres (verrouillée) le dit en haut à droite. Sortie de
/// `UniversalComposerBar` : elle ne lit que des valeurs et rend ses trois
/// gestes à la barre, qui les relaie à l'hôte (#4560).
struct ComposerRecordingPlate: View {
    let duration: TimeInterval
    let limit: TimeInterval?
    let isRecording: Bool
    let levels: [CGFloat]?
    let isDark: Bool
    let accent: Color
    let secondary: Color
    let accentHex: String
    let textColor: Color
    let reduceMotion: Bool
    let onCancel: () -> Void
    let onKeep: () -> Void
    let onSend: () -> Void

    @Environment(\.composerRecordingHold) private var hold
    @State private var unsampledWidth: CGFloat = 0

    private var gesture: RecordingGesturePhase { hold.phase }
    private var cancelProgress: CGFloat { hold.cancelProgress }
    private var canSend: Bool { duration >= UniversalComposerBar.minimumSendableDuration }
    private var waveColor: Color { isDark ? .white : accent }

    var body: some View {
        VStack(spacing: MeeshySpacing.sm) {
            HStack(alignment: .firstTextBaseline) {
                ComposerRecordingTimer(duration: duration, limit: limit, isRecording: isRecording,
                                       timerColor: textColor, isProminent: true)
                Spacer(minLength: MeeshySpacing.sm)
                lockedBadge
            }
            wave
                .frame(maxWidth: .infinity)
                .frame(height: ComposerRecordingWaveLaw.plateHeight)
                .accessibilityHidden(true)
            controls
            holdHint
                .opacity(gesture == .holding ? 1 : 0)
                .accessibilityHidden(gesture != .holding)
        }
        .meeshyMotion(.rise, value: hold.isFingerDown)
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.sm)
        .meeshyGlass(in: UniversalComposerBar.fieldShape, tint: MeeshyColors.error.opacity(0.12))
    }

    // MARK: - Maintien et verrou

    /// Le cadenas OUVERT se montre à mesure que le doigt monte vers le verrou
    /// (#21963) ; le mot « Verrouillé » n'apparaît qu'une fois la prise mains
    /// libres. Relâcher avant le seuil l'efface par le ressort du kit.
    @ViewBuilder
    private var lockedBadge: some View {
        if gesture == .holding {
            Image(systemName: "lock.open")
                .font(.footnote.weight(.medium))
                .foregroundStyle(textColor.opacity(0.7))
                .opacity(hold.lockProgress)
                .offset(y: lockRise)
                .accessibilityHidden(true)
        } else {
            Label(String(localized: "composer.recording.locked", defaultValue: "Verrouillé", bundle: .main),
                  systemImage: "lock")
                .font(.footnote.weight(.medium))
                .foregroundStyle(textColor.opacity(0.7))
                .transition(.opacity)
        }
    }

    /// La ligne d'aide glisse avec le doigt et s'efface à mesure qu'il
    /// approche du seuil d'annulation. Elle garde sa place au verrouillage :
    /// la plaque ne change pas de hauteur quand le doigt la quitte.
    private var holdHint: some View {
        Label(String(localized: "composer.recording.holdHint",
                     defaultValue: "En maintenant : glisser à gauche annule, vers le haut verrouille", bundle: .main),
              systemImage: "chevron.left")
            .font(.footnote)
            .foregroundStyle(textColor.opacity(0.65))
            .frame(maxWidth: .infinity, alignment: .leading)
            .offset(x: holdHintShift)
            .opacity(holdHintOpacity)
            .transition(.opacity)
    }

    private var lockRise: CGFloat {
        guard !reduceMotion else { return 0 }
        let remaining: CGFloat = 1 - hold.lockProgress
        return remaining * MeeshySpacing.sm
    }

    private var holdHintOpacity: Double {
        let fade: CGFloat = 1 - cancelProgress * 0.6
        return Double(fade)
    }

    private var holdHintShift: CGFloat {
        guard !reduceMotion else { return 0 }
        let travel: CGFloat = cancelProgress * RecordingGestureTrack.cancelDistance / 2
        return -travel
    }

    // MARK: - Onde

    @ViewBuilder
    private var wave: some View {
        if let levels, !levels.isEmpty {
            ComposerRecordingWaveShape(levels: ComposerWaveLevels(isRecording ? levels.map { Double($0) } : []))
                .fill(LinearGradient(colors: [waveColor.opacity(0.95), waveColor.opacity(0.55)],
                                     startPoint: .top, endPoint: .bottom))
                .animation(reduceMotion ? nil : .spring(response: 0.08, dampingFraction: 0.6), value: levels)
        } else {
            unsampledWave
        }
    }

    /// Un hôte qui ne relaie pas les niveaux du micro garde les barres qui
    /// battent seules.
    private var unsampledWave: some View {
        HStack(spacing: ComposerRecordingWaveLaw.barSpacing) {
            ForEach(unsampledBars, content: asyncRenderRowContent)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { unsampledWidth = $0 }
    }

    private var unsampledBars: [AsyncRenderRow<Int, ComposerWaveformBar>] {
        let accentColor = isDark ? "FFFFFF" : accentHex
        return (0..<ComposerRecordingWaveLaw.barCount(width: unsampledWidth)).map { index in
            AsyncRenderRow(id: index, content: ComposerWaveformBar(index: index, isRecording: isRecording,
                                                                   accentColor: accentColor))
        }
    }

    // MARK: - Les trois issues

    /// Libellées quand elles tiennent ; en disques de verre, libellé dit au
    /// lecteur d'écran, quand une langue longue ou le texte agrandi les ferait
    /// déborder. Chaque bouton du kit joue son propre retour : la plaque n'en
    /// ajoute qu'un, l'erreur qui dit pourquoi « Garder » trop tôt ne garde rien.
    /// Le `ViewThatFits` vit hors de `body` : ses candidats sont mesurés sur le
    /// rendu asynchrone d'iOS 26 (#9135), et l'onde voisine n'en est pas un.
    private var controls: some View {
        ViewThatFits(in: .horizontal) {
            labeledControls
            compactControls
        }
    }

    private var labeledControls: some View {
        HStack(spacing: MeeshySpacing.smPlus) {
            MeeshyButton(cancelTitle, systemImage: "xmark", kind: .danger, size: .s44) { onCancel() }
                .accessibilityHint(cancelHint)
            Spacer(minLength: 0)
            MeeshyButton(keepTitle, systemImage: "stop.fill", kind: .outline, size: .s44) { keep() }
                .accessibilityHint(keepHint)
                .opacity(canSend ? 1 : 0.4)
                .meeshyMotion(.rise, value: canSend)
            sendButton
        }
    }

    private var compactControls: some View {
        HStack(spacing: MeeshySpacing.smPlus) {
            MeeshyGlassButton(systemImage: "xmark", label: cancelTitle, hint: cancelHint,
                              kind: .destructive, size: .s44) { onCancel() }
            Spacer(minLength: 0)
            MeeshyGlassButton(systemImage: "stop.fill", label: keepTitle, hint: keepHint, size: .s44) { keep() }
                .opacity(canSend ? 1 : 0.4)
                .meeshyMotion(.rise, value: canSend)
            sendButton
        }
    }

    private func keep() {
        guard canSend else {
            HapticFeedback.error()
            return
        }
        onKeep()
    }

    private var cancelTitle: String {
        String(localized: "composer.recording.cancel.short", defaultValue: "Annuler", bundle: .main)
    }
    private var cancelHint: String {
        String(localized: "composer.recording.cancel.hint", defaultValue: "Supprime le message vocal en cours", bundle: .main)
    }
    private var keepTitle: String {
        String(localized: "composer.recording.keep", defaultValue: "Garder", bundle: .main)
    }
    private var keepHint: String {
        String(localized: "composer.recording.stopAndAttach.hint", defaultValue: "Place le message vocal dans les pièces jointes pour l'éditer avant l'envoi", bundle: .main)
    }

    private var sendButton: some View {
        Button {
            guard canSend else {
                HapticFeedback.error()
                return
            }
            onSend()
        } label: {
            ZStack {
                Circle()
                    .fill(LinearGradient(colors: [accent, secondary], startPoint: .topLeading, endPoint: .bottomTrailing))
                    .frame(width: 44, height: 44)
                    .shadow(color: accent.opacity(canSend ? 0.4 : 0), radius: 6, y: 2)
                Image(systemName: "arrow.up")
                    .font(.headline.weight(.bold))
                    .foregroundStyle(Color.white)
            }
            .opacity(canSend ? 1 : 0.4)
            .contentShape(Rectangle())
        }
        .meeshyMotion(.rise, value: canSend)
        .accessibilityLabel(String(localized: "composer.recording.send", defaultValue: "Envoyer le message vocal", bundle: .main))
        .accessibilityHint(canSend
            ? String()
            : String(localized: "composer.recording.send.hint.too_short", defaultValue: "Maintenez encore pour atteindre la durée minimum", bundle: .main))
    }
}

/// L'onde tracée en UN chemin : chaque image de l'animation retrace toutes les
/// barres d'un seul remplissage, au lieu d'une vue animée par barre.
nonisolated struct ComposerRecordingWaveShape: Shape {
    var levels: ComposerWaveLevels

    var animatableData: ComposerWaveLevels {
        get { levels }
        set { levels = newValue }
    }

    func path(in rect: CGRect) -> Path {
        let width = ComposerRecordingWaveLaw.barWidth
        let step = width + ComposerRecordingWaveLaw.barSpacing
        let count = ComposerRecordingWaveLaw.barCount(width: rect.width)
        let originX = rect.midX - (CGFloat(count) * step - ComposerRecordingWaveLaw.barSpacing) / 2
        let corner = CGSize(width: width / 2, height: width / 2)
        var path = Path()
        for index in 0..<count {
            let level = ComposerRecordingWaveLaw.level(at: index, barCount: count, levels: levels.values)
            let height = ComposerRecordingWaveLaw.barHeight(level: level, maxHeight: rect.height)
            let bar = CGRect(x: originX + CGFloat(index) * step, y: rect.midY - height / 2, width: width, height: height)
            path.addRoundedRect(in: bar, cornerSize: corner)
        }
        return path
    }
}
