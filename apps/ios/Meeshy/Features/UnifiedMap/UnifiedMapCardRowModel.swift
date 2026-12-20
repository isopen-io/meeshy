import Foundation
import MeeshySDK

/// La géométrie d'une rangée de fiches : toutes de même largeur, centrées, les voisines dépassant des bords.
nonisolated struct UnifiedMapCardRowMetrics: Equatable, Sendable {
    let cardWidth: Double
    let spacing: Double
    /// La marge de chaque côté de la rangée : elle centre la première et la dernière fiche.
    let inset: Double

    var stride: Double { cardWidth + spacing }
}

/// LA RANGÉE DE FICHES (#21325, vues A2 et A3), en règles pures : sa géométrie, la fiche qui s'arrête au centre, et le
/// montage paresseux. La vue (`UnifiedMapPersonCardRow`) ne fait que les projeter.
nonisolated enum UnifiedMapCardRow {
    static let spacing: Double = 12
    /// Ce qui dépasse d'une voisine, de chaque côté.
    static let peek: Double = 28
    static let maximumCardWidth: Double = 420
    /// Le calme après lequel la fiche arrêtée choisit la personne.
    static let settleCalm: Duration = .milliseconds(150)
    /// Les voisines montées de part et d'autre de la fiche centrée.
    static let mountedNeighbors = 1
    /// La moitié de l'ancienne fiche (196 pt, #24114) : deux rangées, l'en-tête et les boutons.
    static let minimumCardHeight: Double = 98

    static func metrics(containerWidth: Double) -> UnifiedMapCardRowMetrics {
        let available = max(0, containerWidth - 2 * (peek + spacing))
        let cardWidth = min(maximumCardWidth, available)
        return UnifiedMapCardRowMetrics(cardWidth: cardWidth, spacing: spacing,
                                        inset: max(0, (containerWidth - cardWidth) / 2))
    }

    /// Le chemin défilé depuis la première fiche, lu sur le bord de TÊTE du contenu : le gauche, ou le droit en RTL.
    static func scrolled(contentMinX: Double, contentMaxX: Double, containerWidth: Double,
                         isRightToLeft: Bool) -> Double {
        isRightToLeft ? contentMaxX - containerWidth : -contentMinX
    }

    /// La largeur du contenu : les fiches, leurs écarts et les deux marges.
    static func contentWidth(metrics: UnifiedMapCardRowMetrics, count: Int) -> Double {
        guard count > 0 else { return 0 }
        return Double(count) * metrics.cardWidth + Double(count - 1) * metrics.spacing + 2 * metrics.inset
    }

    /// Le même chemin, lu sur le décalage natif du défilement (iOS 18) : en RTL il se compte depuis l'autre bout.
    static func scrolled(contentOffsetX: Double, metrics: UnifiedMapCardRowMetrics, count: Int, containerWidth: Double,
                         isRightToLeft: Bool) -> Double {
        guard isRightToLeft else { return contentOffsetX }
        return contentWidth(metrics: metrics, count: count) - containerWidth - contentOffsetX
    }

    /// La fiche la plus proche du centre ; un rebond en bout de rangée reste sur la fiche du bout. `nil` sans fiche.
    static func settledIndex(scrolled: Double, metrics: UnifiedMapCardRowMetrics, count: Int) -> Int? {
        guard count > 0 else { return nil }
        guard metrics.stride > 0, scrolled.isFinite else { return 0 }
        let nearest = Int((scrolled / metrics.stride).rounded())
        return min(count - 1, max(0, nearest))
    }

    static func settledId(scrolled: Double, metrics: UnifiedMapCardRowMetrics, rail: [String]) -> String? {
        settledIndex(scrolled: scrolled, metrics: metrics, count: rail.count).map { rail[$0] }
    }

    /// Les fiches montées : la centrée et ses voisines. Une personne choisie hors du rail (ou personne) : le début.
    static func mounted(around selected: String?, in rail: [String]) -> Set<String> {
        guard !rail.isEmpty else { return [] }
        let center = selected.flatMap(rail.firstIndex(of:)) ?? 0
        let lower = max(0, center - mountedNeighbors)
        let upper = min(rail.count - 1, center + mountedNeighbors)
        return Set(rail[lower...upper])
    }
}

/// Ce que l'arrêt sur une page demande : ouvrir ma fiche, ou choisir la personne.
nonisolated enum UnifiedMapCardSettle: Equatable, Sendable {
    case me
    case person(String)
    /// Un ami dont je ne connais que la dernière position (#25070).
    case known(String)
}

/// LES PAGES DE LA RANGÉE (#24116) : MA fiche d'abord, puis celle de chaque personne localisée, dans l'ordre du rail,
/// puis celle de chaque ami dont je connais la dernière position (#25070) : depuis ma fiche, glisser mène toujours à
/// l'ami suivant du rail.
/// Balayer d'une fiche à l'autre change de personne ; balayer tout à gauche, au-delà du premier ami, ramène sur ma
/// fiche et ses réglages. Ma page porte l'identifiant de ma tête de rail : le rail et la rangée disent le même choix.
nonisolated enum UnifiedMapCardPages {
    static let me = UnifiedMapRailModel.meId

    static func ids(people: [String], known: [String] = []) -> [String] {
        let located = unique(people.filter { $0 != me })
        let remembered = unique(known.filter { $0 != me && !located.contains($0) })
        return [me] + located + remembered
    }

    /// La page au centre : la personne choisie si elle a sa fiche, sinon la mienne.
    static func centered(selected: String?, in pages: [String]) -> String {
        guard let selected, pages.contains(selected) else { return me }
        return selected
    }

    static func settled(on id: String, known: [String] = []) -> UnifiedMapCardSettle {
        if id == me { return .me }
        return known.contains(id) ? .known(id) : .person(id)
    }

    /// Les personnes parmi les pages montées : seules elles ont des signaux à suivre et un lieu à nommer.
    static func people(in mounted: Set<String>) -> Set<String> {
        mounted.subtracting([me])
    }

    private static func unique(_ ids: [String]) -> [String] {
        ids.reduce(into: [String]()) { kept, id in
            if !kept.contains(id) { kept.append(id) }
        }
    }
}

/// UN GLISSEMENT QUI SUIT LE DOIGT (`apps/ios/CLAUDE.md`, « Les gestes de glissement sont PROGRESSIFS ») : ce
/// qu'on tire bouge pendant le geste, et relâché avant les trois quarts de sa course il revient sans effet. Seul un
/// geste surtout vertical tire : un balayage horizontal appartient à la rangée de fiches.
nonisolated enum UnifiedMapPull {
    static let travel: Double = 80
    static let commitShare = 0.75

    /// Le décalage vers le bas que le doigt donne ; vers le haut ou de côté, rien.
    static func offset(translationX: Double, translationY: Double) -> Double {
        guard translationY > 0, translationY > abs(translationX) else { return 0 }
        return translationY
    }

    static func progress(offset: Double) -> Double {
        min(1, max(0, offset / travel))
    }

    static func commits(offset: Double) -> Bool {
        offset >= travel * commitShare
    }
}
