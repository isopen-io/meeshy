import SwiftUI

// MARK: - La piste du lecteur

/// La piste d'un lecteur audio : la forme d'onde, ou la barre de lecture d'un
/// fichier audio (#21179), dans le ruban de frottement. Une feuille : elle ne se
/// redessine qu'au franchissement d'une barre, pas à chaque tic de la lecture
/// (#21526).
struct AudioWaveformTrack: View, Equatable {
    let heights: [CGFloat]
    let fraction: Double
    let playedColor: Color
    let isDark: Bool
    let drawsProgressBar: Bool

    static func == (lhs: AudioWaveformTrack, rhs: AudioWaveformTrack) -> Bool {
        guard lhs.drawsProgressBar == rhs.drawsProgressBar, lhs.playedColor == rhs.playedColor,
              lhs.isDark == rhs.isDark else { return false }
        if lhs.drawsProgressBar { return lhs.fraction == rhs.fraction }
        return lhs.heights == rhs.heights && lhs.playedBars == rhs.playedBars
    }

    private var playedBars: Int {
        AudioWaveformStripLayout.playedBars(count: heights.count, progress: fraction)
    }

    var body: some View {
        GeometryReader { geo in
            Group {
                if drawsProgressBar {
                    AudioFileProgressBar(width: geo.size.width, fraction: fraction, playedColor: playedColor, isDark: isDark)
                } else {
                    AudioWaveformBars(heights: heights, playedBars: playedBars, width: geo.size.width,
                                      playedColor: playedColor, isDark: isDark)
                }
            }
            .frame(width: geo.size.width, height: geo.size.height, alignment: .center)
        }
        .frame(height: AudioWaveformStripLayout.stripHeight)
    }
}

// MARK: - Les barres

/// Les barres de l'onde : des capsules fines, serrées, qui remplissent la
/// largeur d'un bord à l'autre ; les barres lues à la couleur de lecture.
struct AudioWaveformBars: View {
    let heights: [CGFloat]
    let playedBars: Int
    let width: CGFloat
    let playedColor: Color
    let isDark: Bool

    var body: some View {
        let slot = width / CGFloat(max(1, heights.count))
        let barWidth = max(1.5, slot * 0.62)
        HStack(spacing: 0) {
            ForEach(heights.indices, id: \.self) { index in
                Capsule(style: .continuous)
                    .fill(index < playedBars ? playedColor : (isDark ? Color.white.opacity(0.20) : Color.black.opacity(0.12)))
                    .frame(width: barWidth, height: heights[index])
                    .frame(width: slot, height: AudioWaveformStripLayout.barsHeight, alignment: .center)
            }
        }
        .frame(width: width, height: AudioWaveformStripLayout.barsHeight, alignment: .center)
    }
}
