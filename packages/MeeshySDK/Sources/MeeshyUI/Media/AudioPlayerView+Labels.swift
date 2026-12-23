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

    /// Ce que le COMPTEUR retranche : rien tant qu'on n'écoute pas. Au repos il
    /// dit toujours la durée entière, même d'un vocal déjà écouté jusqu'au bout,
    /// où il affichait « 0:00 » (#25948).
    public var counterElapsed: TimeInterval { isLive ? elapsed : 0 }

    public init(fraction: Double, elapsed: TimeInterval, isLive: Bool) {
        self.fraction = fraction
        self.elapsed = elapsed
        self.isLive = isLive
    }
}

/// Le titre d'un audio qui n'est pas un simple vocal (#21179) : le glyphe et la nature d'un talkie ou d'une
/// messagerie ; le NOM seul d'un fichier (#21694), dont la nature passe au lecteur d'écran. Quand la forme le
/// veut (`titleOpensFullscreen`) et que l'hôte ouvre un plein écran, le titre en est le bouton.
struct AudioKindHeading: View {
    let heading: AudioKindPresentation.Heading
    let accent: Color
    let isDark: Bool
    var onOpenFullscreen: (() -> Void)? = nil

    var body: some View {
        if let onOpenFullscreen {
            Button(action: onOpenFullscreen) {
                row.contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(heading.accessibilityTitle)
            .accessibilityHint(String(localized: "media.audio.open.fullscreen.hint",
                                      defaultValue: "Affiche la vue plein écran avec les options de sauvegarde",
                                      bundle: .module))
        } else {
            row
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(heading.accessibilityTitle)
        }
    }

    private var row: some View {
        HStack(spacing: MeeshySpacing.xs) {
            if let symbol = heading.symbol {
                Image(systemName: symbol)
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                    .foregroundStyle(accent)
                    .accessibilityHidden(true)
            }
            Text(heading.title)
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                .foregroundStyle(heading.isFileTitle
                                 ? MeeshyColors.textPrimary(isDark: isDark)
                                 : MeeshyColors.textSecondary(isDark: isDark))
                .lineLimit(1)
                .truncationMode(heading.isFileTitle ? .middle : .tail)
            Spacer(minLength: 0)
        }
    }
}
