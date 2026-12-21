import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Le spectre radial d'un talkie

/// **Le héros d'un talkie en plein écran** (#21694) : son spectre en rayons autour du portrait, à la palette des
/// fréquences (`TalkieSpectrumPalette.conic`, le grave en haut, l'aigu dans le sens horaire), comme la bulle du
/// talkie en direct. Il montre le son joué à l'instant (`AudioSpectrumLaw`) ; figé sur le spectre moyen au repos ;
/// dix images par seconde sous « Réduire les animations ». Le cadran posé dessous garde l'avancement et le
/// frottement circulaire : ce spectre ne prend aucun toucher et ne parle pas.
struct AudioFullscreenRadialSpectrum: View {
    let spectrum: AudioFullscreenSpectrumInput
    let innerRadius: CGFloat
    let band: CGFloat

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    @State private var reportedAt = Date()

    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    var body: some View {
        let side = 2 * (innerRadius + band)
        Group {
            if spectrum.isPlaying, !spectrum.frames.isEmpty {
                TimelineView(.animation(minimumInterval: reduceMotion ? AudioSpectrumLaw.reducedMotionFrameInterval : nil)) { context in
                    let time = AudioSpectrumLaw.interpolatedTime(reported: spectrum.currentTime, reportedAt: reportedAt,
                                                                 now: context.date, isPlaying: true, rate: spectrum.rate)
                    let index = AudioSpectrumLaw.frameIndex(time: time, hop: spectrum.hop, frameCount: spectrum.frames.count)
                    rays(index.map { spectrum.frames[$0] } ?? spectrum.restingFrame)
                }
            } else {
                rays(spectrum.restingFrame)
            }
        }
        .frame(width: side, height: side)
        .adaptiveOnChange(of: spectrum.currentTime) { _, _ in reportedAt = Date() }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func rays(_ bars: [Float]) -> some View {
        let innerRadius = innerRadius
        let band = band
        return Canvas { graphics, size in
            let center = CGPoint(x: size.width / 2, y: size.height / 2)
            let path = AudioFullscreenRadialSpectrumRule.rays(bars: bars, center: center, innerRadius: innerRadius, band: band)
            graphics.stroke(path, with: .conicGradient(TalkieSpectrumPalette.conic, center: center, angle: .degrees(-90)),
                            style: StrokeStyle(lineWidth: AudioFullscreenRadialSpectrumRule.rayWidth, lineCap: .round))
        }
    }
}

/// Ce que le spectre radial lit : les trames de la piste jouée et la tête de lecture.
struct AudioFullscreenSpectrumInput {
    let frames: [[Float]]
    let restingFrame: [Float]
    let hop: TimeInterval
    let currentTime: TimeInterval
    let isPlaying: Bool
    let rate: Double
}

/// La géométrie des rayons : la barre i à `2π·i/n − π/2`, du bord du portrait vers l'extérieur, d'au moins un
/// point (le silence se lit comme un cercle), d'au plus la bande du cadran.
nonisolated enum AudioFullscreenRadialSpectrumRule {
    static let rayWidth: CGFloat = 3
    static let minimumLength: CGFloat = 1

    static func length(level: Float, band: CGFloat) -> CGFloat {
        let clamped = level.isFinite ? CGFloat(min(1, max(0, level))) : 0
        return max(minimumLength, clamped * band)
    }

    static func rays(bars: [Float], center: CGPoint, innerRadius: CGFloat, band: CGFloat) -> Path {
        var path = Path()
        let count = max(1, bars.count)
        for (index, level) in bars.enumerated() {
            let angle = 2 * Double.pi * Double(index) / Double(count) - Double.pi / 2
            let start = innerRadius + rayWidth / 2
            let end = start + length(level: level, band: band - rayWidth)
            path.move(to: CGPoint(x: center.x + start * CGFloat(cos(angle)), y: center.y + start * CGFloat(sin(angle))))
            path.addLine(to: CGPoint(x: center.x + end * CGFloat(cos(angle)), y: center.y + end * CGFloat(sin(angle))))
        }
        return path
    }
}

/// Le cadran d'un talkie ne trace pas d'onde : une piste muette (des points) garde l'avancement et le curseur,
/// et le spectre se lève juste au-delà.
extension AudioFullscreenDialRule {
    static let silentTrack = [Float](repeating: 0, count: barCount)
    static let spectrumInset: CGFloat = gap + 4
}

// MARK: - La capsule d'un fichier son

/// **Le héros d'un fichier son en plein écran** (#21694) : son nom en titre, une grande capsule dont le remplissage
/// dit l'avancement, et le temps qui reste (« −1:23 ») qui décroît. Pas de forme d'onde. La capsule se frotte au
/// doigt et se règle par pas pour VoiceOver ; le miroir de droite à gauche vaut pour le remplissage ET le frottement.
struct AudioFullscreenFileHero: View {
    let title: String
    let fraction: Double
    let total: TimeInterval
    let width: CGFloat
    let accent: Color
    let isDark: Bool
    let onSeek: (Double) -> Void
    let carousel: AudioFullscreenCarouselActions

    @Environment(\.layoutDirection) private var layoutDirection

    static let capsuleHeight: CGFloat = 28
    /// La marge de toucher invisible autour de la capsule : 28 pt dessinés, 44 pt sous le doigt.
    static let touchOutset: CGFloat = 8
    static let adjustmentStep: Double = 0.05

    var body: some View {
        let isRightToLeft = layoutDirection == .rightToLeft
        VStack(spacing: MeeshySpacing.md) {
            Text(title)
                .font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .semibold))
                .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                .lineLimit(2)
                .truncationMode(.middle)
                .multilineTextAlignment(.center)
            AudioProgressCapsule(width: width, fraction: fraction, playedColor: accent, isDark: isDark,
                                 isRightToLeft: isRightToLeft, height: Self.capsuleHeight)
                .contentShape(Rectangle().inset(by: -Self.touchOutset))
                .gesture(DragGesture(minimumDistance: 0).onEnded { value in
                    onSeek(AudioProgressCapsuleGeometry.scrubFraction(locationX: value.location.x, width: width,
                                                                       isRightToLeft: isRightToLeft))
                })
                .environment(\.layoutDirection, .leftToRight)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(String(localized: "audio.fullscreen.position", defaultValue: "Position de lecture", bundle: .main))
                .accessibilityValue(AudioWaveformChipLaw.spokenPercent(fraction: fraction))
                .accessibilityAdjustableAction { direction in
                    let step = direction == .increment ? Self.adjustmentStep : -Self.adjustmentStep
                    onSeek(AudioProgressCapsuleGeometry.clampedFraction(fraction + step))
                }
                .modifier(carousel)
            if let remaining = AudioWaveformChipLaw.remainingLabel(total: total, elapsed: fraction * total) {
                Text(remaining)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                    .monospacedDigit()
                    .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
                    .meeshyMotion(.rise, value: remaining)
                    .accessibilityHidden(true)
            }
        }
        .frame(width: width)
    }
}

// MARK: - Tourner la page au lecteur d'écran

/// Les actions « Média suivant » et « Média précédent » que VoiceOver trouve sur l'élément central du héros : le
/// portrait d'un vocal ou d'un talkie, la capsule d'un fichier son. Le héros change de forme, pas ses chemins (#21694).
struct AudioFullscreenCarouselActions: ViewModifier {
    let onNext: (() -> Void)?
    let onPrevious: (() -> Void)?

    func body(content: Content) -> some View {
        content
            .accessibilityAction(named: Text(String(localized: "feed.carousel.next", defaultValue: "Média suivant", bundle: .main))) {
                onNext?()
            }
            .accessibilityAction(named: Text(String(localized: "feed.carousel.previous", defaultValue: "Média précédent", bundle: .main))) {
                onPrevious?()
            }
    }
}
