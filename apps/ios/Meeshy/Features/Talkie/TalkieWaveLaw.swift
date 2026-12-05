import Foundation
import MeeshyUI

/// Le niveau d'une voix du talkie (#17310, #20531) : sa moyenne quadratique, son plancher, et le lissage qui suit
/// l'attaque d'une syllabe sans trembler entre deux. Le plancher et le lissage sont ceux du SDK
/// (`MeeshyVoiceLevelLaw`), que l'onde vive d'une note talkie lit aussi (#21889) : une seule loi du niveau.
nonisolated enum TalkieWaveLaw {
    /// En deçà, c'est le silence ; 0 dBFS est le plafond.
    static let floorDecibels: Float = MeeshyVoiceLevelLaw.floorDecibels
    /// Montée rapide, descente lente : l'onde suit l'attaque d'une syllabe sans trembler entre deux.
    static let attack: Float = MeeshyVoiceLevelLaw.attack
    static let release: Float = MeeshyVoiceLevelLaw.release

    /// La moyenne quadratique d'un tampon PCM, appelée sur le fil audio.
    static func rms(_ samples: UnsafeBufferPointer<Float>) -> Float {
        guard !samples.isEmpty else { return 0 }
        let energy = samples.reduce(Float(0)) { $0 + $1 * $1 }
        return (energy / Float(samples.count)).squareRoot()
    }

    static func smoothed(previous: Float, target: Float) -> Float {
        MeeshyVoiceLevelLaw.smoothed(previous: previous, target: target)
    }
}
