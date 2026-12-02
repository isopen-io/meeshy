import Foundation
import MeeshySDK

/// LA DENSITÉ GARDÉE POUR LA SESSION (#21324) : par cadre, en mémoire seulement, bornée. La réponse de la passerelle
/// dépend du lecteur (auteurs bloqués écartés, `private, no-cache`) : ce magasin n'est donc jamais partagé entre deux
/// comptes, et rien n'en part sur le disque.
final class UnifiedMapDensityStore {
    static let capacity = 32

    private var cellsByKey: [String: [UnifiedMapDensityCell]] = [:]
    private var keysByAge: [String] = []

    nonisolated deinit {}

    /// La dernière densité peinte, quel que soit son cadre : ce que la carte montre à la réouverture.
    var latest: [UnifiedMapDensityCell]? {
        keysByAge.last.flatMap { cellsByKey[$0] }
    }

    func cells(for key: String) -> [UnifiedMapDensityCell]? {
        cellsByKey[key]
    }

    func keep(_ cells: [UnifiedMapDensityCell], for key: String) {
        cellsByKey[key] = cells
        keysByAge = keysByAge.filter { $0 != key } + [key]
        let overflow = keysByAge.count - Self.capacity
        guard overflow > 0 else { return }
        keysByAge.prefix(overflow).forEach { cellsByKey.removeValue(forKey: $0) }
        keysByAge = Array(keysByAge.dropFirst(overflow))
    }

    func clear() {
        cellsByKey = [:]
        keysByAge = []
    }
}
