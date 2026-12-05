import Foundation

/// **La loi du spectre d'un talkie, en VALEURS** (#21694). Le talkie en direct (bulle, ruban) et le spectre du
/// lecteur lisent les mêmes 120 bandes (`TalkieSpectrumAnalyzer`), la même réduction en barres, le même niveau
/// moyen et le même régime sous « Réduire les animations » : dix images par seconde. Pure ; les vues la consomment.
public nonisolated enum AudioSpectrumLaw {
    /// Les barres du spectre d'un lecteur : assez pour lire la voix, assez peu pour rester des barres.
    public static let barCount = 32
    /// L'intervalle des images d'un spectre sous « Réduire les animations ».
    public static let reducedMotionFrameInterval: TimeInterval = 0.1
    /// Le pas d'analyse d'un son lu : vingt spectres par seconde, le rythme du moteur.
    public static let minimumHop: TimeInterval = 0.05
    /// Le plafond de spectres gardés pour un son : au-delà, le pas s'allonge (borne mémoire).
    public static let maximumFrames = 3_600
    /// L'avance au plus prise entre deux tics du moteur : un tic perdu ne fait pas courir le spectre.
    public static let maximumLead: TimeInterval = 0.1

    /// Le pas d'analyse d'un son de `duration` secondes : 50 ms, allongé pour tenir sous `maximumFrames`.
    public static func hop(duration: TimeInterval) -> TimeInterval {
        guard duration.isFinite, duration > 0 else { return minimumHop }
        return max(minimumHop, duration / Double(maximumFrames))
    }

    /// Les `count` barres d'un spectre de bandes : chaque barre garde la plus forte des bandes qu'elle couvre. Une
    /// valeur non finie compte pour 0, toute valeur est bornée à 0…1.
    public static func bars(bands: [Float], count: Int = barCount) -> [Float] {
        guard count > 0 else { return [] }
        guard !bands.isEmpty else { return [Float](repeating: 0, count: count) }
        return (0..<count).map { bar in
            let lower = bar * bands.count / count
            let upper = max(lower + 1, (bar + 1) * bands.count / count)
            return bands[lower..<min(upper, bands.count)].reduce(Float(0)) { max($0, clamped($1)) }
        }
    }

    /// Le niveau moyen d'un spectre, dans 0…1 : ce que dessine un spectre sous « Réduire les animations ».
    public static func meanLevel(bands: [Float]) -> Float {
        guard !bands.isEmpty else { return 0 }
        return bands.reduce(Float(0)) { $0 + clamped($1) } / Float(bands.count)
    }

    /// Le spectre du REPOS : la moyenne, barre par barre, de tout le son. Un son vide donne une ligne de base.
    public static func restingFrame(frames: [[Float]], count: Int = barCount) -> [Float] {
        guard !frames.isEmpty else { return [Float](repeating: 0, count: count) }
        return (0..<count).map { bar in
            frames.reduce(Float(0)) { $0 + (bar < $1.count ? clamped($1[bar]) : 0) } / Float(frames.count)
        }
    }

    /// Le spectre qui sonne à `time` : la trame `⌊time / hop⌋`, bornée au son ; `nil` sans trame.
    public static func frameIndex(time: TimeInterval, hop: TimeInterval, frameCount: Int) -> Int? {
        guard frameCount > 0 else { return nil }
        guard time.isFinite, hop.isFinite, hop > 0, time > 0 else { return 0 }
        return min(frameCount - 1, Int(time / hop))
    }

    /// La tête de lecture entre deux tics du moteur : le temps rapporté, plus le temps écoulé depuis, à la vitesse
    /// de lecture, sans prendre plus de `maximumLead` d'avance. Au repos, le temps rapporté.
    public static func interpolatedTime(reported: TimeInterval, reportedAt: Date, now: Date,
                                        isPlaying: Bool, rate: Double) -> TimeInterval {
        guard isPlaying, rate.isFinite, rate > 0 else { return reported }
        let lead = max(0, min(maximumLead, now.timeIntervalSince(reportedAt) * rate))
        return reported + lead
    }

    private static func clamped(_ value: Float) -> Float {
        guard value.isFinite else { return 0 }
        return min(1, max(0, value))
    }
}
