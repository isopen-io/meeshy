import Foundation

/// **L'onde du vocal se lit grande, et rien ne la double** (#18526, puis
/// directive porteur, #21526). Le ruban est la zone de
/// frottement, haute comme une cible de toucher ; les barres, amplifiées par
/// une courbe perceptive franche, y sont centrées ; le compteur se pose en
/// texte contouré en leur centre. La bande basse, qui portait la puce « durée /
/// décompte + pourcentage », n'existe plus : le pourcentage s'écrit sous
/// l'anneau de la commande (#21749). Une loi pure : la vue ne calcule aucune
/// hauteur.
nonisolated public enum AudioWaveformStripLayout {
    /// Hauteur du ruban : la zone de frottement, une cible de toucher entière.
    public static let stripHeight: CGFloat = 44
    /// La bande des barres, centrée dans le ruban.
    public static let barsHeight: CGFloat = 28
    /// La marge verticale de la rangée d'un lecteur sans carte.
    public static let flatRowPadding: CGFloat = 8

    public static let barMinHeight: CGFloat = 3
    /// Les barres montent jusqu'au bord de leur bande, moins une marge d'un point.
    public static var barMaxHeight: CGFloat { barsHeight - 2 }
    /// Exposant de la courbe perceptive : 0,5 relève les passages calmes bien
    /// plus que l'ancien 0,65 — l'onde se lit « amplifiée ».
    public static let amplitudeCurve: Double = 0.5

    /// Hauteur d'une barre pour une amplitude normalisée `0…1`.
    public static func barHeight(normalized: Double) -> CGFloat {
        guard normalized.isFinite else { return barMinHeight }
        let clamped = max(0, min(1, normalized))
        return max(barMinHeight, CGFloat(pow(clamped, amplitudeCurve)) * barMaxHeight)
    }

    /// La forme procédurale servie tant que les vrais échantillons se décodent.
    public static func placeholderHeight(index: Int) -> CGFloat {
        let seed = Double(index * 7 + 3)
        let base = 0.3 + sin(seed) * 0.25 + cos(seed * 0.5) * 0.15
        return barHeight(normalized: base)
    }

    /// Les hauteurs des `count` barres : les échantillons ramenés au nombre de
    /// barres, ou la forme procédurale tant qu'ils se décodent.
    public static func barHeights(samples: [Float], count: Int) -> [CGFloat] {
        guard count > 0 else { return [] }
        guard !samples.isEmpty else { return (0..<count).map(placeholderHeight(index:)) }
        return (0..<count).map { index in
            barHeight(normalized: Double(samples[min(samples.count - 1, index * samples.count / count)]))
        }
    }

    /// **Les trois états d'une barre, et la tête** (#25948) : `head` là où on lit,
    /// `played` ce que cette écoute vient de lire, `heard` ce qui a déjà été
    /// écouté un jour, `unheard` ce qui ne l'a jamais été.
    public enum BarTone: Sendable, Equatable { case head, played, heard, unheard }

    public static func tone(index: Int, playedBars: Int, heardBars: Int) -> BarTone {
        if index < playedBars { return index == playedBars - 1 ? .head : .played }
        return index < heardBars ? .heard : .unheard
    }

    /// La barre de tête se dresse : la position se lit aussi sans la couleur.
    public static func drawnHeight(_ height: CGFloat, tone: BarTone) -> CGFloat {
        tone == .head ? barMaxHeight : height
    }

    /// Le nombre de barres lues : une barre l'est quand son centre est atteint.
    /// Il ne change qu'au franchissement d'une barre : c'est lui, pas la
    /// fraction, que la feuille des barres compare.
    public static func playedBars(count: Int, progress: Double) -> Int {
        guard count > 0, progress.isFinite else { return 0 }
        let clamped = max(0, min(1, progress))
        return min(count, Int((clamped * Double(count) - 0.5).rounded(.down)) + 1)
    }
}
