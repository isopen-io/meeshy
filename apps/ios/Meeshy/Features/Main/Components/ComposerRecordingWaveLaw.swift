import SwiftUI

/// **L'onde d'une prise vocale, sur toute la largeur de la plaque** (#21961).
/// Loi pure : combien de barres tiennent, quel niveau chacune lit dans les
/// échantillons du micro, et quelle hauteur elle prend.
nonisolated enum ComposerRecordingWaveLaw {
    static let barWidth: CGFloat = 3
    static let barSpacing: CGFloat = 3
    static let floorHeight: CGFloat = 4
    static let plateHeight: CGFloat = 72

    static func barCount(width: CGFloat) -> Int {
        max(1, Int((width + barSpacing) / (barWidth + barSpacing)))
    }

    /// Les échantillons sont interpolés sur le nombre de barres : une seule
    /// courbe continue, la plus ancienne à gauche. Borné à 0…1, parce qu'un
    /// ressort qui dépasse sa cible ne doit pas sortir une barre de la plaque.
    static func level(at index: Int, barCount: Int, levels: [Double]) -> Double {
        guard let first = levels.first else { return 0 }
        guard levels.count > 1, barCount > 1 else { return clamped(first) }
        let position = Double(index) * Double(levels.count - 1) / Double(barCount - 1)
        let low = min(max(Int(position.rounded(.down)), 0), levels.count - 1)
        let high = min(low + 1, levels.count - 1)
        let share = position - Double(low)
        return clamped(levels[low] * (1 - share) + levels[high] * share)
    }

    static func barHeight(level: Double, maxHeight: CGFloat) -> CGFloat {
        let floor = min(floorHeight, maxHeight)
        return floor + (maxHeight - floor) * CGFloat(clamped(level))
    }

    private static func clamped(_ level: Double) -> Double {
        min(max(level, 0), 1)
    }
}

/// Les niveaux de l'onde comme vecteur ANIMABLE : SwiftUI interpole chaque
/// barre entre deux relevés du micro, au lieu de sauter vingt fois par seconde.
/// Deux vecteurs de longueurs différentes se complètent par des zéros.
nonisolated struct ComposerWaveLevels: VectorArithmetic, Equatable {
    var values: [Double]

    init(_ values: [Double]) {
        self.values = values
    }

    static var zero: ComposerWaveLevels { ComposerWaveLevels([]) }

    static func + (lhs: ComposerWaveLevels, rhs: ComposerWaveLevels) -> ComposerWaveLevels {
        combined(lhs, rhs) { $0 + $1 }
    }

    static func - (lhs: ComposerWaveLevels, rhs: ComposerWaveLevels) -> ComposerWaveLevels {
        combined(lhs, rhs) { $0 - $1 }
    }

    mutating func scale(by rhs: Double) {
        values = values.map { $0 * rhs }
    }

    var magnitudeSquared: Double {
        values.reduce(0) { $0 + $1 * $1 }
    }

    static func == (lhs: ComposerWaveLevels, rhs: ComposerWaveLevels) -> Bool {
        let count = max(lhs.values.count, rhs.values.count)
        return lhs.padded(to: count) == rhs.padded(to: count)
    }

    private func padded(to count: Int) -> [Double] {
        values + Array(repeating: 0, count: max(0, count - values.count))
    }

    private static func combined(_ lhs: ComposerWaveLevels, _ rhs: ComposerWaveLevels,
                                 _ operation: (Double, Double) -> Double) -> ComposerWaveLevels {
        let count = max(lhs.values.count, rhs.values.count)
        return ComposerWaveLevels(zip(lhs.padded(to: count), rhs.padded(to: count)).map(operation))
    }
}
