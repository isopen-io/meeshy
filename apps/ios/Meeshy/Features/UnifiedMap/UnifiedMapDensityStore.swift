import Foundation
import MeeshySDK

/// Des cellules et LEUR maille : une cellule ne porte que son centre, donc des cellules encore peintes pendant qu'un
/// cadre d'une autre maille se charge se dessinent à la taille sous laquelle elles ont été servies, jamais à celle du
/// cadre demandé.
nonisolated struct UnifiedMapDensityGrid: Equatable, Sendable {
    let cells: [UnifiedMapDensityCell]
    let cellSize: NearbyDensityCellSize
}

/// CE QUE LA CARTE GARDE POUR LA SESSION (#21324) : par cadre, en mémoire seulement, borné. La réponse de la passerelle
/// dépend du lecteur (auteurs bloqués écartés, `private, no-cache`) : un magasin n'est donc jamais partagé entre deux
/// comptes, et rien n'en part sur le disque. La densité et les publications ont chacune le leur.
final class UnifiedMapFrameStore<Value> {
    static var capacity: Int { 32 }

    private var valuesByKey: [String: Value] = [:]
    private var keysByAge: [String] = []

    nonisolated deinit {}

    /// La dernière valeur gardée, quel que soit son cadre : ce que la carte montre à la réouverture.
    var latest: Value? {
        keysByAge.last.flatMap { valuesByKey[$0] }
    }

    func value(for key: String) -> Value? {
        valuesByKey[key]
    }

    func keep(_ value: Value, for key: String) {
        valuesByKey[key] = value
        keysByAge = keysByAge.filter { $0 != key } + [key]
        let overflow = keysByAge.count - Self.capacity
        guard overflow > 0 else { return }
        keysByAge.prefix(overflow).forEach { valuesByKey.removeValue(forKey: $0) }
        keysByAge = Array(keysByAge.dropFirst(overflow))
    }

    func clear() {
        valuesByKey = [:]
        keysByAge = []
    }
}

typealias UnifiedMapDensityStore = UnifiedMapFrameStore<UnifiedMapDensityGrid>
/// Les publications servies pour un cadre, AVEC le point que chaque auteur a consenti : une épingle se repose depuis
/// cette mémoire sans retomber sur le badge de lieu.
typealias UnifiedMapPublicationsStore = UnifiedMapFrameStore<[NearbyPost]>

extension UnifiedMapFrameStore where Value == UnifiedMapDensityGrid {
    func grid(for key: String) -> UnifiedMapDensityGrid? {
        value(for: key)
    }
}
