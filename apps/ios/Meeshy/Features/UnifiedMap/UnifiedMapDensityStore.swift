import Foundation
import MeeshySDK

/// Des cellules et LEUR maille : une cellule ne porte que son centre, donc des cellules encore peintes pendant qu'un
/// cadre d'une autre maille se charge se dessinent à la taille sous laquelle elles ont été servies, jamais à celle du
/// cadre demandé.
nonisolated struct UnifiedMapDensityGrid: Equatable, Sendable {
    let cells: [UnifiedMapDensityCell]
    let cellSize: NearbyDensityCellSize
}

/// LA DENSITÉ GARDÉE POUR LA SESSION (#21324) : par cadre, en mémoire seulement, bornée. La réponse de la passerelle
/// dépend du lecteur (auteurs bloqués écartés, `private, no-cache`) : ce magasin n'est donc jamais partagé entre deux
/// comptes, et rien n'en part sur le disque.
final class UnifiedMapDensityStore {
    static let capacity = 32

    private var gridsByKey: [String: UnifiedMapDensityGrid] = [:]
    private var keysByAge: [String] = []

    nonisolated deinit {}

    /// La dernière densité peinte, quel que soit son cadre : ce que la carte montre à la réouverture.
    var latest: UnifiedMapDensityGrid? {
        keysByAge.last.flatMap { gridsByKey[$0] }
    }

    func grid(for key: String) -> UnifiedMapDensityGrid? {
        gridsByKey[key]
    }

    func keep(_ grid: UnifiedMapDensityGrid, for key: String) {
        gridsByKey[key] = grid
        keysByAge = keysByAge.filter { $0 != key } + [key]
        let overflow = keysByAge.count - Self.capacity
        guard overflow > 0 else { return }
        keysByAge.prefix(overflow).forEach { gridsByKey.removeValue(forKey: $0) }
        keysByAge = Array(keysByAge.dropFirst(overflow))
    }

    func clear() {
        gridsByKey = [:]
        keysByAge = []
    }
}
