import SwiftUI
import MeeshyUI

/// **Pendant une prise vocale, toute la plaque est l'enregistreur** (#21961) :
/// le grand minuteur, l'onde sur toute la largeur, puis les trois issues —
/// annuler, garder (vers les pièces jointes), envoyer. Sortie de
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

    private var canSend: Bool { duration >= UniversalComposerBar.minimumSendableDuration }
    private var waveColor: Color { isDark ? .white : accent }

    var body: some View {
        VStack(spacing: MeeshySpacing.sm) {
            ComposerRecordingTimer(duration: duration, limit: limit, isRecording: isRecording,
                                   timerColor: textColor, isProminent: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            wave
                .frame(maxWidth: .infinity)
                .frame(height: ComposerRecordingWaveLaw.plateHeight)
                .accessibilityHidden(true)
            controls
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.sm)
        .meeshyGlass(in: UniversalComposerBar.fieldShape, tint: MeeshyColors.error.opacity(0.12))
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
        GeometryReader { geometry in
            HStack(spacing: ComposerRecordingWaveLaw.barSpacing) {
                ForEach(0..<ComposerRecordingWaveLaw.barCount(width: geometry.size.width), id: \.self) { index in
                    ComposerWaveformBar(index: index, isRecording: isRecording,
                                        accentColor: isDark ? "FFFFFF" : accentHex)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
        }
    }

    // MARK: - Les trois issues

    private var controls: some View {
        HStack(spacing: MeeshySpacing.smPlus) {
            MeeshyGlassButton(
                systemImage: "xmark",
                label: String(localized: "composer.recording.cancel", defaultValue: "Annuler l'enregistrement", bundle: .main),
                hint: String(localized: "composer.recording.cancel.hint", defaultValue: "Supprime le message vocal en cours", bundle: .main),
                kind: .destructive,
                size: .s44
            ) {
                onCancel()
            }

            Spacer(minLength: 0)

            MeeshyGlassButton(
                systemImage: "stop.fill",
                label: String(localized: "composer.recording.stopAndAttach", defaultValue: "Arrêter et ajouter aux pièces jointes", bundle: .main),
                hint: String(localized: "composer.recording.stopAndAttach.hint", defaultValue: "Place le message vocal dans les pièces jointes pour l'éditer avant l'envoi", bundle: .main),
                size: .s44,
                haptic: .none
            ) {
                guard canSend else {
                    HapticFeedback.error()
                    return
                }
                HapticFeedback.medium()
                onKeep()
            }
            .opacity(canSend ? 1 : 0.4)
            .meeshyMotion(.rise, value: canSend)

            sendButton
        }
    }

    private var sendButton: some View {
        Button {
            guard canSend else {
                HapticFeedback.error()
                return
            }
            HapticFeedback.medium()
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
