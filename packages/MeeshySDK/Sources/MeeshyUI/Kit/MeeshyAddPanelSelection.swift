import Foundation

/// Pourquoi un toucher ne choisit pas : l'élément est déjà dans la zone de
/// l'hôte, ou le plafond de l'hôte est atteint.
public nonisolated enum MeeshyAddPanelRefusal: String, Sendable, Equatable, CaseIterable {
    case committed
    case full
}

/// **La sélection du panneau d'ajout (K56)**, cumulée entre onglets et entre
/// sources (loi 4) : ce que la zone de l'hôte tient déjà (`committed`), puis ce
/// qu'on vient de choisir (`picked`), dans l'ordre du choix, jusqu'au plafond
/// de l'hôte (`cap`, `nil` sans plafond). Un élément porte le numéro de sa
/// place dans la zone : la zone d'abord, puis la sélection en cours, là où
/// l'hôte la posera.
public nonisolated struct MeeshyAddPanelSelection<ID: Hashable & Sendable>: Equatable, Sendable {
    public let committed: [ID]
    public let picked: [ID]
    public let cap: Int?

    public init(committed: [ID] = [], picked: [ID] = [], cap: Int? = nil) {
        self.committed = committed
        self.picked = picked
        self.cap = cap
    }

    /// Les éléments de la zone et ceux choisis, chacun une fois.
    public var count: Int { committed.count + pending.count }

    /// Ce qui reste avant le plafond ; `nil` sans plafond.
    public var remaining: Int? { cap.map { max(0, $0 - count) } }

    public var isFull: Bool { remaining == 0 }

    /// Le numéro d'un élément dans la zone ; `nil` s'il n'est ni dans la zone, ni choisi.
    public func number(of id: ID) -> Int? {
        if let rank = committed.firstIndex(of: id) { return rank + 1 }
        if let rank = pending.firstIndex(of: id) { return committed.count + rank + 1 }
        return nil
    }

    /// Toucher un élément : il se choisit, se retire, ou se refuse. Retirer
    /// passe avant le plafond : un panneau plein se vide toujours.
    public func toggled(_ id: ID) -> MeeshyAddPanelToggle<ID> {
        if committed.contains(id) { return .refused(.committed) }
        if picked.contains(id) {
            return .unpicked(MeeshyAddPanelSelection(committed: committed, picked: picked.filter { $0 != id }, cap: cap))
        }
        if isFull { return .refused(.full) }
        let next = MeeshyAddPanelSelection(committed: committed, picked: picked + [id], cap: cap)
        return .picked(next, number: next.number(of: id) ?? next.count)
    }

    private var pending: [ID] { picked.filter { !committed.contains($0) } }
}

/// Ce qu'un toucher a fait de la sélection.
public nonisolated enum MeeshyAddPanelToggle<ID: Hashable & Sendable>: Equatable, Sendable {
    case picked(MeeshyAddPanelSelection<ID>, number: Int)
    case unpicked(MeeshyAddPanelSelection<ID>)
    case refused(MeeshyAddPanelRefusal)

    /// La sélection suivante ; `nil` quand le toucher est refusé (rien ne change).
    public var selection: MeeshyAddPanelSelection<ID>? {
        switch self {
        case .picked(let selection, _), .unpicked(let selection): return selection
        case .refused: return nil
        }
    }

    /// Le numéro que l'élément vient de prendre ; `nil` s'il n'a pas été choisi.
    public var number: Int? {
        guard case .picked(_, let number) = self else { return nil }
        return number
    }
}
