import SwiftUI
import MeeshySDK

extension AudioPlayerView {
    // MARK: - Speed Chip
    var speedChip: some View {
        AudioPlayerSpeedChip(
            speed: player.speed,
            isCompact: context.isCompact,
            isDark: isDark,
            accent: accent,
            onCycleSpeed: { player.cycleSpeed() }
        )
    }

    // MARK: - Context Actions
    @ViewBuilder
    var contextActions: some View {
        if context == .composerAttachment {
            HStack(spacing: MeeshySpacing.xs) {
                if let onEdit = onEdit {
                    Button { onEdit() } label: {
                        Image(systemName: "waveform.and.magnifyingglass")
                            .font(.system(size: MeeshyIconSize.xs))
                            .foregroundColor(isDark ? .white.opacity(0.45) : .black.opacity(0.35))
                            .frame(width: 26, height: 26)
                    }
                    .accessibilityLabel(String(localized: "media.audio.edit", bundle: .module))
                }
                if let onDelete = onDelete {
                    Button { onDelete() } label: {
                        Image(systemName: "xmark.circle.fill")
                            .meeshyScaledFont(MeeshyIconSize.sm)
                            .foregroundStyle(MeeshyColors.error)
                    }
                    .accessibilityLabel(String(localized: "common.delete", bundle: .module))
                }
            }
        }
    }

    // MARK: - Chrome
    var playerBackground: some View {
        RoundedRectangle(cornerRadius: context.cornerRadius)
            .fill(isDark ? Color.white.opacity(0.05) : Color.black.opacity(0.03))
            .overlay(
                RoundedRectangle(cornerRadius: context.cornerRadius)
                    .stroke(isDark ? Color.white.opacity(0.08) : Color.black.opacity(0.05), lineWidth: MeeshyBorder.hairline)
            )
    }
}
