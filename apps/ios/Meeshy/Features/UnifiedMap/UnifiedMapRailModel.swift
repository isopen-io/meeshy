import Foundation
import MeeshySDK

/// Une entrée du rail : moi, une personne localisée, ou quelqu'un dont le partage vient de finir.
nonisolated struct UnifiedMapRailEntry: Identifiable, Equatable, Sendable {
    nonisolated enum Kind: Sendable {
        case me, person, ended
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
/// puis, estompés, ceux dont le partage vient de finir. Un partage fini n'a pas de fiche : il ne se choisit pas. Moi,
/// toujours en tête, je suis choisi quand ma fiche est ouverte (`selected == meId`, #24115).
nonisolated enum UnifiedMapRailModel {
    static let meId = "unifiedMap.rail.me"

    static func entries(rail: [String], ended: [String], selected: String?) -> [UnifiedMapRailEntry] {
        let people = rail.map { UnifiedMapRailEntry(id: $0, kind: .person, isSelected: $0 == selected) }
        let finished = ended
            .filter { !rail.contains($0) }
            .map { UnifiedMapRailEntry(id: $0, kind: .ended, isSelected: false) }
        return [UnifiedMapRailEntry(id: meId, kind: .me, isSelected: selected == meId)] + people + finished
    }

    static func handle(rail: [String]) -> UnifiedMapRailHandle {
        UnifiedMapRailHandle(leadId: rail.first, others: max(0, rail.count - 1))
    }
}
