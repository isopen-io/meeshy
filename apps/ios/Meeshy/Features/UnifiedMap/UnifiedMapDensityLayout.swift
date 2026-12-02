import Foundation
import MeeshySDK

/// Des cellules d'une même teinte de seau : UN calque de la carte.
nonisolated struct UnifiedMapDensityPatch: Equatable, Sendable {
    let tint: UnifiedMapDensityPalette.Tint
    let cells: [UnifiedMapDensityCell]
}

/// CE QUE LA DENSITÉ POSE SUR LA CARTE (#21324) : les cellules peintes rangées par seau de teinte, leurs coins, et la
/// cellule qu'un toucher désigne. Des fonctions pures ; la carte ne fait que les projeter.
nonisolated enum UnifiedMapDensityLayout {

    /// Les cellules peintes, groupées par seau de teinte, dans l'ordre où chaque seau apparaît. Une cellule que les
    /// types allumés ne peignent pas est absente.
    static func patches(_ cells: [UnifiedMapDensityCell], enabled: Set<PublicationKind>,
                        peak: Int) -> [UnifiedMapDensityPatch] {
        let painted = cells.compactMap { cell in
            UnifiedMapDensity.paint(cell, enabled: enabled, peak: peak).map { paint in
                (tint: UnifiedMapDensityPalette.bucket(paint), cell: cell)
            }
        }
        let cellsByTint = Dictionary(grouping: painted, by: { $0.tint }).mapValues { group in group.map { $0.cell } }
        let tintsInOrder = painted.map { $0.tint }.reduce(into: [UnifiedMapDensityPalette.Tint]()) { order, tint in
            guard !order.contains(tint) else { return }
            order.append(tint)
        }
        return tintsInOrder.map { UnifiedMapDensityPatch(tint: $0, cells: cellsByTint[$0] ?? []) }
    }

    /// La zone qu'un toucher ouvre. Une cellule sous le seuil se voit en neutre mais ne s'ouvre pas (sa feuille dirait
    /// le type et le compte que le masque tait) ; une cellule que les types allumés ne peignent pas non plus.
    static func hit(_ point: UnifiedMapPoint, cells: [UnifiedMapDensityCell], cellSize: NearbyDensityCellSize,
                    enabled: Set<PublicationKind>) -> UnifiedMapDensityCell? {
        cells.first { cell in
            cell.counts != nil
                && UnifiedMapDensity.paint(cell, enabled: enabled, peak: 0) != nil
                && contains(point, cell: cell, cellSize: cellSize)
        }
    }

    /// Bornes semi-ouvertes : le bord sud et le bord ouest appartiennent à la cellule, les deux autres à ses voisines.
    /// Un point sur une arête commune ne désigne donc qu'une cellule.
    static func contains(_ point: UnifiedMapPoint, cell: UnifiedMapDensityCell,
                         cellSize: NearbyDensityCellSize) -> Bool {
        let half = cellSize.degrees / 2
        return point.latitude >= cell.latitude - half && point.latitude < cell.latitude + half
            && point.longitude >= cell.longitude - half && point.longitude < cell.longitude + half
    }

    /// Les quatre coins d'une cellule, dans l'ordre d'un contour.
    static func corners(of cell: UnifiedMapDensityCell, cellSize: NearbyDensityCellSize) -> [UnifiedMapPoint] {
        let half = cellSize.degrees / 2
        let south = max(-90, cell.latitude - half), north = min(90, cell.latitude + half)
        let west = cell.longitude - half, east = cell.longitude + half
        return [
            UnifiedMapPoint(latitude: south, longitude: west),
            UnifiedMapPoint(latitude: south, longitude: east),
            UnifiedMapPoint(latitude: north, longitude: east),
            UnifiedMapPoint(latitude: north, longitude: west),
        ]
    }
}
