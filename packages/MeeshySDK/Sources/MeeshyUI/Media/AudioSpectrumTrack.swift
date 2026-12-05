import SwiftUI

// MARK: - Le spectre d'un talkie

/// **Le spectre d'un talkie lu** (#21694) : des barres posées sur une ligne de base, du grave à gauche à l'aigu à
/// droite, à la palette des fréquences du talkie en direct (`TalkieSpectrumPalette`). Pendant la lecture, il montre
/// le son joué À L'INSTANT : la trame de la tête de lecture, interpolée entre deux tics du moteur par
/// `AudioSpectrumLaw.interpolatedTime`. Au repos, il est figé sur le spectre moyen du son. Sous « Réduire les
/// animations », dix images par seconde. Décoratif : la piste qui le porte parle pour lui.
struct AudioSpectrumTrack: View {
    let frames: [[Float]]
    let restingFrame: [Float]
    let hop: TimeInterval
    let elapsed: TimeInterval
    let isPlaying: Bool
    let rate: Double
    let isDark: Bool

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    @State private var reportedAt = Date()

    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    var body: some View {
        Group {
            if isPlaying, !frames.isEmpty {
                TimelineView(.animation(minimumInterval: reduceMotion ? AudioSpectrumLaw.reducedMotionFrameInterval : nil)) { context in
                    let time = AudioSpectrumLaw.interpolatedTime(reported: elapsed, reportedAt: reportedAt,
                                                                 now: context.date, isPlaying: isPlaying, rate: rate)
                    let index = AudioSpectrumLaw.frameIndex(time: time, hop: hop, frameCount: frames.count)
                    AudioSpectrumBars(bars: index.map { frames[$0] } ?? restingFrame, isDark: isDark)
                }
            } else {
                AudioSpectrumBars(bars: restingFrame, isDark: isDark)
            }
        }
        .frame(height: AudioWaveformStripLayout.barsHeight)
        .adaptiveOnChange(of: elapsed) { _, _ in reportedAt = Date() }
        .accessibilityHidden(true)
    }
}

/// Les barres d'une trame : une capsule par barre, de la ligne de base vers le haut, et la ligne de base elle-même
/// toujours tracée — un silence se lit comme une ligne, pas comme un vide. Publiques : la citation et le plein écran
/// (app) dessinent le même spectre figé.
public struct AudioSpectrumBars: View {
    let bars: [Float]
    let isDark: Bool

    public init(bars: [Float], isDark: Bool) {
        self.bars = bars
        self.isDark = isDark
    }

    public var body: some View {
        Canvas { graphics, size in
            let count = max(1, bars.count)
            let slot = size.width / CGFloat(count)
            let barWidth = max(1.5, slot * 0.6)
            let baseline = size.height
            let shading = GraphicsContext.Shading.linearGradient(
                TalkieSpectrumPalette.linear, startPoint: .zero, endPoint: CGPoint(x: size.width, y: 0))
            var path = Path()
            for (index, level) in bars.enumerated() {
                let height = AudioSpectrumBarsGeometry.barHeight(level: level, maxHeight: baseline)
                let x = CGFloat(index) * slot + (slot - barWidth) / 2
                path.addRoundedRect(in: CGRect(x: x, y: baseline - height, width: barWidth, height: height),
                                    cornerSize: CGSize(width: barWidth / 2, height: barWidth / 2))
            }
            graphics.fill(path, with: shading)
            var line = graphics
            line.opacity = isDark ? 0.35 : 0.25
            line.fill(Path(CGRect(x: 0, y: baseline - 1, width: size.width, height: 1)), with: shading)
        }
    }
}

/// La hauteur d'une barre de spectre : au moins la ligne de base, au plus la bande.
nonisolated enum AudioSpectrumBarsGeometry {
    static let minimumHeight: CGFloat = 2

    static func barHeight(level: Float, maxHeight: CGFloat) -> CGFloat {
        guard maxHeight > 0 else { return 0 }
        let clamped = level.isFinite ? CGFloat(min(1, max(0, level))) : 0
        return max(minimumHeight, clamped * maxHeight)
    }
}
