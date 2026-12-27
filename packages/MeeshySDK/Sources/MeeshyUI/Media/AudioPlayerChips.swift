import SwiftUI
import MeeshySDK

// MARK: - Speed Chip

/// La puce de vitesse, à droite de l'onde : le verre du kit (K01), teinté à
/// l'accent hors ×1. Le pourcentage d'avancement se lit au-dessus du bouton de
/// la commande (`AudioProgressPercentBadge`, #21526), avec l'affordance plein écran.
/// La puce se dessine petite ; sa cible prend la hauteur de la rangée, sans
/// toucher la nappe de frottement voisine. La tenir puis glisser règle la
/// vitesse, à droite plus vite, à gauche plus lentement (#25948).
struct AudioPlayerSpeedChip: View {
    let speed: PlaybackSpeed
    let isCompact: Bool
    let isDark: Bool
    let accent: Color
    let onCycleSpeed: () -> Void
    let onSpeed: (PlaybackSpeed) -> Void

    var body: some View {
        let isDefault = speed == .x1_0
        let chipFg: Color = isDefault
            ? (isDark ? .white.opacity(0.55) : .black.opacity(0.45))
            : .white
        return Button {
            onCycleSpeed()
        } label: {
            Text(speed.label)
                .meeshyScaledFont(isCompact ? 9 : 10, weight: .bold, design: .monospaced)
                .foregroundStyle(chipFg)
                .padding(.horizontal, isCompact ? 7 : 8)
                .padding(.vertical, isCompact ? 2 : 3)
                .meeshyGlass(in: Capsule(), tone: .theme, density: .dense,
                             tint: isDefault ? nil : accent, isInteractive: true)
                .frame(minHeight: AudioWaveformStripLayout.stripHeight)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(String(localized: "media.audio.speed.cycle",
                                   defaultValue: "Vitesse de lecture \(speed.label)",
                                   bundle: .module))
        .playbackHoldAdjust(PlaybackAdjustment(speed: speed, onSpeed: onSpeed), isDark: isDark,
                            showsSpeed: false, onTap: onCycleSpeed)
    }
}

/// La porte du plein écran là où aucun pourcentage ne s'écrit (#25948).
struct AudioExpandButton: View {
    let isDark: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: "arrow.up.left.and.arrow.down.right")
                .font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .semibold))
                .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
                .frame(width: 28, height: AudioWaveformStripLayout.stripHeight)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(String(localized: "media.audio.open.fullscreen.action",
                                   defaultValue: "Ouvrir en plein écran", bundle: .module))
    }
}
