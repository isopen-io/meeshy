import CoreGraphics
import Foundation

/// Le niveau d'une voix (#17310, #20531, #21889) : son plancher, et le lissage
/// qui suit l'attaque d'une syllabe sans trembler entre deux. Site UNIQUE : le
/// talkie de l'app (`TalkieWaveLaw`) et l'onde vive du lecteur le lisent.
nonisolated public enum MeeshyVoiceLevelLaw {
    /// En deçà, c'est le silence ; 0 dBFS est le plafond.
    public static let floorDecibels: Float = -50
    /// Montée rapide, descente lente.
    public static let attack: Float = 0.55
    public static let release: Float = 0.12

    /// Un niveau en dBFS ramené à 0…1 entre le plancher et 0 dBFS.
    public static func level(decibels: Float) -> Float {
        guard decibels.isFinite else { return 0 }
        return clamp((decibels - floorDecibels) / -floorDecibels)
    }

    public static func smoothed(previous: Float, target: Float) -> Float {
        let goal = clamp(target)
        let from = clamp(previous)
        let rate = goal > from ? attack : release
        return clamp(from + (goal - from) * rate)
    }

    static func clamp(_ value: Float) -> Float {
        guard !value.isNaN else { return 0 }
        return min(max(value, 0), 1)
    }
}

/// L'onde VIVE d'une note (#21889) : pendant la lecture, ses barres montent et
/// descendent avec le niveau du son joué. Au silence elles s'abaissent au quart
/// de leur forme sans disparaître ; à pleine voix elles la retrouvent.
///
/// Le niveau passe par un CUBE : une voix de talkie est normalisée (−16 dBFS),
/// son niveau se tient entre 0,5 et 0,9 (mesuré au simulateur), et une échelle
/// linéaire n'y bougeait que de 15 %. Le cube rend chaque syllabe visible.
nonisolated public enum AudioLiveWaveLaw {
    /// La part de sa forme qu'une barre garde au silence.
    public static let restingScale: CGFloat = 0.25
    public static let levelExponent: Float = 3

    public static func heights(base: [CGFloat], level: Float) -> [CGFloat] {
        let shaped = pow(MeeshyVoiceLevelLaw.clamp(level), levelExponent)
        let scale = restingScale + (1 - restingScale) * CGFloat(shaped)
        return base.map { max(AudioWaveformStripLayout.barMinHeight, $0 * scale) }
    }
}
