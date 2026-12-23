import SwiftUI

// MARK: - La piste du lecteur

/// La piste d'un lecteur audio, dans le ruban de frottement, sous la FORME que sa nature lui donne (#21694) :
/// l'onde d'un vocal, le spectre d'un talkie, la capsule d'un fichier son. Une feuille : l'onde ne se redessine
/// qu'au franchissement d'une barre, la capsule qu'au changement de pixel, pas à chaque tic de la lecture (#21526).
struct AudioWaveformTrack: View, Equatable {
    let track: AudioKindPresentation.Track
    let heights: [CGFloat]
    /// La part lue par l'écoute EN COURS ; 0 au repos.
    let fraction: Double
    /// La part déjà écoutée un jour, qui reste teintée plus bas.
    var heardFraction: Double = 0
    let playedColor: Color
    let isDark: Bool
    var isRightToLeft: Bool = false
    var spectrum: AudioSpectrumInput = .empty

    static func == (lhs: AudioWaveformTrack, rhs: AudioWaveformTrack) -> Bool {
        guard lhs.track == rhs.track, lhs.playedColor == rhs.playedColor, lhs.isDark == rhs.isDark else { return false }
        switch lhs.track {
        case .progressCapsule:
            return lhs.isRightToLeft == rhs.isRightToLeft
                && AudioProgressCapsuleGeometry.quantized(lhs.fraction) == AudioProgressCapsuleGeometry.quantized(rhs.fraction)
                && AudioProgressCapsuleGeometry.quantized(lhs.heardFraction) == AudioProgressCapsuleGeometry.quantized(rhs.heardFraction)
        case .spectrum:
            return lhs.spectrum == rhs.spectrum
        case .waveform:
            return lhs.heights == rhs.heights && lhs.playedBars == rhs.playedBars && lhs.heardBars == rhs.heardBars
        }
    }

    private var playedBars: Int {
        AudioWaveformStripLayout.playedBars(count: heights.count, progress: fraction)
    }

    private var heardBars: Int {
        AudioWaveformStripLayout.playedBars(count: heights.count, progress: heardFraction)
    }

    var body: some View {
        GeometryReader { geo in
            Group {
                switch track {
                case .progressCapsule:
                    AudioProgressCapsule(width: geo.size.width, fraction: fraction, playedColor: playedColor,
                                         isDark: isDark, isRightToLeft: isRightToLeft, heardFraction: heardFraction)
                case .spectrum:
                    AudioSpectrumTrack(frames: spectrum.frames, restingFrame: spectrum.restingFrame, hop: spectrum.hop,
                                       elapsed: spectrum.elapsed, isPlaying: spectrum.isPlaying, rate: spectrum.rate,
                                       isDark: isDark)
                case .waveform:
                    AudioWaveformBars(heights: heights, playedBars: playedBars, heardBars: heardBars, width: geo.size.width,
                                      playedColor: playedColor, isDark: isDark)
                }
            }
            .frame(width: geo.size.width, height: geo.size.height, alignment: .center)
        }
        .frame(height: AudioWaveformStripLayout.stripHeight)
    }
}

/// Ce que le spectre lit du lecteur : les trames analysées et la tête de lecture. Comparé sur le NOMBRE de trames
/// (une analyse ne change qu'en entier), jamais trame par trame.
struct AudioSpectrumInput: Equatable {
    let frames: [[Float]]
    let restingFrame: [Float]
    let hop: TimeInterval
    let elapsed: TimeInterval
    let isPlaying: Bool
    let rate: Double

    static let empty = AudioSpectrumInput(frames: [], restingFrame: [], hop: AudioSpectrumLaw.minimumHop,
                                          elapsed: 0, isPlaying: false, rate: 1)

    static func == (lhs: AudioSpectrumInput, rhs: AudioSpectrumInput) -> Bool {
        lhs.frames.count == rhs.frames.count && lhs.hop == rhs.hop && lhs.elapsed == rhs.elapsed
            && lhs.isPlaying == rhs.isPlaying && lhs.rate == rhs.rate && lhs.restingFrame == rhs.restingFrame
    }
}

// MARK: - Les barres

/// Les barres de l'onde : des capsules fines, serrées, qui remplissent la
/// largeur d'un bord à l'autre. Quatre tons (`AudioWaveformStripLayout.BarTone`) :
/// la tête de lecture à l'encre et dressée, le lu à l'accent plein, le déjà
/// écouté à l'accent atténué, le reste neutre.
struct AudioWaveformBars: View {
    let heights: [CGFloat]
    let playedBars: Int
    let heardBars: Int
    let width: CGFloat
    let playedColor: Color
    let isDark: Bool

    var body: some View {
        let slot = width / CGFloat(max(1, heights.count))
        let barWidth = max(1.5, slot * 0.62)
        HStack(spacing: 0) {
            ForEach(heights.indices, id: \.self) { index in
                let tone = AudioWaveformStripLayout.tone(index: index, playedBars: playedBars, heardBars: heardBars)
                Capsule(style: .continuous)
                    .fill(color(tone))
                    .frame(width: barWidth, height: AudioWaveformStripLayout.drawnHeight(heights[index], tone: tone))
                    .frame(width: slot, height: AudioWaveformStripLayout.barsHeight, alignment: .center)
            }
        }
        .frame(width: width, height: AudioWaveformStripLayout.barsHeight, alignment: .center)
    }

    private func color(_ tone: AudioWaveformStripLayout.BarTone) -> Color {
        switch tone {
        case .head: return AudioOutlineRule.ink(isDark: isDark)
        case .played: return playedColor
        case .heard: return playedColor.opacity(AudioProgressRingRecipe.restingTintOpacity)
        case .unheard: return isDark ? Color.white.opacity(0.20) : Color.black.opacity(0.12)
        }
    }
}
