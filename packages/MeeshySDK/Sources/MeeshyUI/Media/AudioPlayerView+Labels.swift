import SwiftUI
import MeeshySDK

// MARK: - Audio Player View

extension AudioPlayerView {
    var kindPresentation: AudioKindPresentation {
        .of(attachment.audioKind, originalName: attachment.originalName)
    }

    /// Pure helper testable : retourne la taille formatée (« 850 KB ») ou ""
    /// quand `fileSize` est 0 (inconnu).
    nonisolated public static func formattedNeedsDownloadLabel(fileSize: Int) -> String {
        guard fileSize > 0 else { return "" }
        return MediaFormat.bytes(Int64(fileSize))
    }

    /// Pure helper testable : retourne « 398 KB / 850 KB » ou un fallback
    /// quand un des deux côtés est inconnu.
    nonisolated public static func formattedDownloadingLabel(
        downloadedBytes: Int64,
        totalBytes: Int64,
        fallbackFileSize: Int
    ) -> String {
        let total: Int64 = totalBytes > 0 ? totalBytes : Int64(fallbackFileSize)
        if total <= 0 && downloadedBytes <= 0 { return "" }
        let left = MediaFormat.bytes(downloadedBytes)
        let right = total > 0 ? MediaFormat.bytes(total) : "?"
        return "\(left) / \(right)"
    }
}

/// The progress an audio bubble renders, resolved once and shared by the
/// waveform tint, the percentage chip and the elapsed timecode.
/// `isLive` distinguishes a playing engine (full accent) from a persisted
/// at-rest position (attenuated accent).
nonisolated public struct AudioProgressDisplay: Sendable, Equatable {
    public let fraction: Double
    public let elapsed: TimeInterval
    public let isLive: Bool

    public init(fraction: Double, elapsed: TimeInterval, isLive: Bool) {
        self.fraction = fraction
        self.elapsed = elapsed
        self.isLive = isLive
    }
}

/// Le titre d'un audio qui n'est pas un simple vocal (#21179) : glyphe et libellé, lus d'un seul tenant.
struct AudioKindHeading: View {
    let heading: AudioKindPresentation.Heading
    let accent: Color
    let isDark: Bool

    var body: some View {
        HStack(spacing: MeeshySpacing.xs) {
            Image(systemName: heading.symbol)
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                .foregroundStyle(accent)
                .accessibilityHidden(true)
            Text(heading.title)
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
                .lineLimit(1)
            if let detail = heading.detail {
                Text(detail)
                    .font(MeeshyFont.relative(MeeshyFont.smallSize))
                    .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }
}

/// La barre de lecture d'un fichier audio (#21179) : une piste, et ce qui a été lu, à l'accent.
struct AudioFileProgressBar: View {
    let width: CGFloat
    let fraction: Double
    let playedColor: Color
    let isDark: Bool

    var body: some View {
        ZStack(alignment: .leading) {
            Capsule(style: .continuous)
                .fill(isDark ? Color.white.opacity(0.20) : Color.black.opacity(0.12))
            Capsule(style: .continuous)
                .fill(playedColor)
                .frame(width: max(0, min(1, fraction)) * width)
        }
        .frame(width: width, height: 4)
        .frame(width: width, height: AudioWaveformStripLayout.barsHeight, alignment: .center)
    }
}
