import CoreGraphics

/// **La grille de nos conversations en commun** (#24853) : deux colonnes, quatre lignes au plus à l'écran. Jusqu'à huit
/// conversations, la grille prend sa hauteur naturelle ; au-delà, son cadre s'arrête à quatre lignes et elle défile
/// DEDANS, verticalement, sans allonger la fiche.
nonisolated enum ProfileSharedConversationsGrid {
    static let columns = 2
    static let maxVisibleLines = 4

    static var maxVisibleCount: Int { columns * maxVisibleLines }

    /// Le nombre de lignes de la grille entière.
    static func lines(count: Int) -> Int {
        guard count > 0 else { return 0 }
        return (count + columns - 1) / columns
    }

    /// Le nombre de lignes que le cadre montre.
    static func visibleLines(count: Int) -> Int {
        min(lines(count: count), maxVisibleLines)
    }

    /// La grille défile dans son cadre dès qu'une conversation ne tient plus dans les quatre lignes.
    static func scrolls(count: Int) -> Bool {
        count > maxVisibleCount
    }

    /// La hauteur du cadre quand la grille défile, `nil` sinon (hauteur naturelle). Une cellule pas encore mesurée
    /// (`cellHeight` nul) emprunte l'estimation, pour que le premier rendu ne s'effondre pas.
    static func frameHeight(count: Int, cellHeight: CGFloat, estimatedCellHeight: CGFloat, spacing: CGFloat) -> CGFloat? {
        guard scrolls(count: count) else { return nil }
        let cell = cellHeight > 0 ? cellHeight : estimatedCellHeight
        let shown = CGFloat(maxVisibleLines)
        return shown * cell + (shown - 1) * spacing
    }
}
