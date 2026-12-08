import SwiftUI

/// **La grille de la feuille de stickers (#22882).**
///
/// Dans une liste, les stickers se touchent, n'ont pas de fond de case, et
/// sont plus grands. Une seule règle pour tout ce qui est un sticker (Mee & Meo,
/// Instants, packs, décorations) : chaque case prend toute la largeur de sa
/// colonne, et rien ne sépare deux cases.
///
/// Trois colonnes sur un téléphone ; une de plus dès qu'une case dépasserait
/// `largestCellSide`, pour qu'une feuille large (iPad) montre plus de stickers
/// au lieu de stickers géants.
public nonisolated enum StickerSheetGrid {

    public static let minimumColumns = 3
    /// La plus grande case : au-delà, la grille gagne une colonne.
    public static let largestCellSide: CGFloat = 140
    /// Le côté d'une case tant que la feuille n'a pas été mesurée.
    public static let unmeasuredCellSide: CGFloat = 110
    /// La définition d'une image fixe par point de case : celle que la grille
    /// avait à 96 pt, gardée quand la case grandit.
    static let stillPixelsPerPoint: CGFloat = 1.875
    /// La définition sous laquelle l'image fixe d'une case ne descend pas.
    public static let stillPixelFloor = 180

    public static func columns(contentWidth: CGFloat?) -> Int {
        guard let contentWidth, contentWidth > 0 else { return minimumColumns }
        return max(minimumColumns, Int((contentWidth / largestCellSide).rounded(.up)))
    }

    /// Le côté d'une case, en points entiers : les cases se partagent toute la
    /// largeur, sans rien entre elles.
    public static func cellSide(contentWidth: CGFloat?) -> CGFloat {
        guard let contentWidth, contentWidth > 0 else { return unmeasuredCellSide }
        return (contentWidth / CGFloat(columns(contentWidth: contentWidth))).rounded(.down)
    }

    /// La définition maximale de l'image fixe d'une case : elle suit la taille
    /// de la case, et ne descend jamais sous celle d'hier.
    public static func stillPixelCap(cellSide: CGFloat) -> Int {
        max(stillPixelFloor, Int((cellSide * stillPixelsPerPoint).rounded(.up)))
    }
}

/// **La grille d'une feuille mesurée** : ce que ses rangées lisent pour se
/// poser. Une valeur, calculée de la largeur du contenu.
public nonisolated struct StickerSheetGridLayout: Equatable, Sendable {

    public let columns: Int
    public let cellSide: CGFloat

    public init(contentWidth: CGFloat?) {
        columns = StickerSheetGrid.columns(contentWidth: contentWidth)
        cellSide = StickerSheetGrid.cellSide(contentWidth: contentWidth)
    }

    public var stillPixelCap: Int { StickerSheetGrid.stillPixelCap(cellSide: cellSide) }

    /// Les colonnes d'une `LazyVGrid` de stickers : des cases de côté fixe, qui se touchent.
    public var items: [GridItem] {
        Array(repeating: GridItem(.fixed(cellSide), spacing: 0), count: columns)
    }
}
