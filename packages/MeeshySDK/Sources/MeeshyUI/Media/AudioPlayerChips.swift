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

// MARK: - Language Selector

/// Bandeau de pastilles de langue audio (original + pistes traduites), une rangée de CHOIX du kit (K04,
/// `MeeshyChipRow`, #21694) teintée à l'accent de la conversation. `onSelect` porte l'effet complet d'un tap
/// (bascule, relais externe, haptique) — le propriétaire reste seul maître de l'état de langue ; la rangée ne joue
/// donc pas de retour à son tour.
struct AudioLanguageStrip: View {
    let translatedAudios: [MessageTranslatedAudio]
    let selectedAudioLanguage: String
    let isDark: Bool
    let accent: Color
    let onSelect: (String) -> Void

    var body: some View {
        MeeshyChipRow(
            chips,
            selection: [selectedChipId],
            label: String(localized: "media.audio.languages", defaultValue: "Langue de l'audio", bundle: .module),
            surface: .theme,
            size: .compact,
            inset: MeeshySpacing.sm,
            haptic: .none,
            onChange: { _, tapped in onSelect(tapped) }
        )
    }

    /// La sentinelle « orig » d'abord, puis une puce par piste traduite ; le drapeau ouvre le titre, le nom de la
    /// langue est ce que le lecteur d'écran dit.
    private var chips: [MeeshyChip<String>] {
        let original = MeeshyChip(
            id: "orig",
            title: "\u{1F50A} " + String(localized: "media.audio.original", defaultValue: "Original", bundle: .module),
            tint: accent,
            accessibilityLabel: String(localized: "media.audio.original", defaultValue: "Original", bundle: .module))
        return [original] + translatedAudios.map { audio in
            let lang = DetectedLanguage.find(code: audio.targetLanguage)
            let name = lang?.name ?? audio.targetLanguage
            return MeeshyChip(id: audio.targetLanguage, title: (lang?.flag ?? "\u{1F310}") + " " + name,
                              tint: accent, accessibilityLabel: name)
        }
    }

    /// La puce choisie : la sentinelle, ou la piste dont le code égale la langue sans tenir compte de la casse.
    private var selectedChipId: String {
        guard selectedAudioLanguage != "orig" else { return "orig" }
        return translatedAudios.first { $0.targetLanguage.lowercased() == selectedAudioLanguage.lowercased() }?
            .targetLanguage ?? selectedAudioLanguage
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
