import Foundation
import MeeshySDK

/// Une entrée du rail : moi, une personne localisée, un ami dont je connais la dernière position, ou quelqu'un dont le
/// partage vient de finir.
nonisolated struct UnifiedMapRailEntry: Identifiable, Equatable, Sendable {
    nonisolated enum Kind: Sendable {
        case me, person, known, ended
    }

    let id: String
    let kind: Kind
    let isSelected: Bool
}

/// Le rail replié en poignée (vue P1) : le premier avatar et le nombre des autres.
nonisolated struct UnifiedMapRailHandle: Equatable, Sendable {
    let leadId: String?
    let others: Int
}

/// LE RAIL, INDEX DES PERSONNES (#21325, vue A1) : moi, puis les personnes dans l'ordre de `UnifiedMapRail.order`,
/// puis les amis dont je connais la dernière position sans les voir en direct (#24949), de la plus récente à la plus
/// ancienne, puis, estompés, ceux dont le partage vient de finir. Un partage fini n'a pas de fiche : il ne se choisit
/// pas. Moi, toujours en tête, je suis choisi quand ma fiche est ouverte (`selected == meId`, #24115).
nonisolated enum UnifiedMapRailModel {
    static let meId = "unifiedMap.rail.me"

    static func entries(rail: [String], known: [String] = [], ended: [String], selected: String?) -> [UnifiedMapRailEntry] {
        let people = rail.map { UnifiedMapRailEntry(id: $0, kind: .person, isSelected: $0 == selected) }
        let live = Set(rail)
        let remembered = unique(known.filter { !live.contains($0) })
        let lastSeen = remembered.map { UnifiedMapRailEntry(id: $0, kind: .known, isSelected: $0 == selected) }
        let listed = live.union(remembered)
        let finished = ended
            .filter { !listed.contains($0) }
            .map { UnifiedMapRailEntry(id: $0, kind: .ended, isSelected: false) }
        return [UnifiedMapRailEntry(id: meId, kind: .me, isSelected: selected == meId)] + people + lastSeen + finished
    }

    /// Les amis dont je connais la dernière position, de la plus récente à la plus ancienne. Le fantôme et le direct
    /// n'y sont pas : la source (`SharedLocationsLive.shownKnown`) les a déjà retirés.
    static func knownOrder(_ known: [LocationKnownPosition]) -> [String] {
        known.sorted { lhs, rhs in lhs.at == rhs.at ? lhs.userId < rhs.userId : lhs.at > rhs.at }.map(\.userId)
    }

    private static func unique(_ ids: [String]) -> [String] {
        var seen = Set<String>()
        return ids.filter { seen.insert($0).inserted }
    }

    static func handle(rail: [String]) -> UnifiedMapRailHandle {
        UnifiedMapRailHandle(leadId: rail.first, others: max(0, rail.count - 1))
    }
}
