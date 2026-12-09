import Foundation
import MeeshyUI

// ============================================================================
// MARK: - RecentMediaSelection
// ============================================================================

/// Ordered multi-selection state for the strip. Pure value type so the
/// begin/toggle/clear semantics stay unit-testable outside SwiftUI.
/// `nonisolated` opts out of the target's MainActor default isolation —
/// without it the synchronous nonisolated tests can't touch the type (same
/// precedent as `MeeshyVideoPlayer.ControlSet`).
nonisolated struct RecentMediaSelection: Equatable {
    private(set) var isActive = false
    private(set) var ids: [String] = []

    var count: Int { ids.count }
    var isEmpty: Bool { ids.isEmpty }

    func index(of id: String) -> Int? { ids.firstIndex(of: id) }

    /// Le plafond de l'hôte (`ComposerAddPanelSeed.selection`), compté avec ce
    /// que sa zone tient déjà ; `nil` sans plafond.
    var cap: Int?
    var committed: [String] = []

    init(cap: Int? = nil) {
        self.cap = cap
    }

    mutating func begin(with id: String) {
        isActive = true
        guard !ids.contains(id) else { return }
        toggle(id)
    }

    /// Entrer en sélection sans rien choisir encore : le bouton « Sélectionner »
    /// de la grille (#9683), et la feuille dont le verbe de l'hôte valide
    /// (« Poser (n) ») choisit dès le premier toucher.
    mutating func activate() {
        isActive = true
    }

    /// Les assets qui ont rejoint la zone d'attachement (par le sélecteur
    /// système) quittent la sélection : ils ne se choisissent plus.
    mutating func discard(_ attached: Set<String>) {
        ids.removeAll { attached.contains($0) }
    }

    /// Le basculement est celui du panneau d'ajout (K56) : une loi pour tout
    /// onglet qui choisit. La bande refuse elle-même l'asset déjà joint.
    /// Rend `false` quand le toucher est refusé (plafond atteint, déjà joint).
    @discardableResult
    mutating func toggle(_ id: String) -> Bool {
        guard isActive else { return false }
        guard let next = MeeshyAddPanelSelection(committed: committed, picked: ids, cap: cap).toggled(id).selection else {
            return false
        }
        ids = next.picked
        return true
    }

    mutating func clear() {
        isActive = false
        ids = []
    }
}

/// **Ce qu'« Ajouter au Kernel » laisse de la sélection** (G5, #22800). Seule
/// la barre de sélection referme la sélection, et seulement quand tout est
/// parti à la feuille ; l'appui long sur une tuile n'y touche jamais. Quand le
/// verbe de l'hôte valide (le montage en feuille), la sélection est le mode
/// même de la grille : elle ne se quitte pas.
nonisolated enum RecentMediaKernelKeepExit: Equatable {
    nonisolated enum Origin: Equatable {
        case tile
        case selectionBar
    }

    case keep
    case exit

    static func after(origin: Origin, confirmsWithHostVerb: Bool, succeeded: Bool) -> Self {
        origin == .selectionBar && succeeded && !confirmsWithHostVerb ? .exit : .keep
    }

    func applied(to selection: RecentMediaSelection) -> RecentMediaSelection {
        guard self == .exit else { return selection }
        var next = selection
        next.clear()
        return next
    }
}

/// **Ce que deviennent les médias résolus pour « Ajouter au Kernel »** (G5,
/// #22800). Seule une feuille encore montée, sous un strip encore là, les
/// prend ; sinon leurs copies s'effacent. Un écran quitté ne parle plus, en
/// réussite comme en échec ; sur un écran présent, ce qui manque s'annonce.
nonisolated enum RecentMediaKernelKeepDelivery: Equatable {
    case hand
    case discard
    case discardAndAnnounce(missing: Int)

    static func after(resolved: Int, requested: Int, stripShown: Bool, portShown: Bool) -> Self {
        guard stripShown else { return .discard }
        guard resolved >= requested else { return .discardAndAnnounce(missing: requested - resolved) }
        return portShown ? .hand : .discard
    }
}

/// **La tête des récents se lit par pages** (#22694) : la grande hauteur du
/// panneau montre vite la dernière tuile ; la tête s'étend alors d'une page,
/// seulement si la précédente était pleine (il en reste), jamais au-delà du
/// plafond — au-delà, « Toute la photothèque ».
nonisolated enum RecentMediaPaging {
    static let step = RecentMediaStrip.headSampleCount
    static let ceiling = 400

    static func nextLimit(current: Int, loaded: Int) -> Int? {
        guard loaded >= current, current < ceiling else { return nil }
        return min(current + step, ceiling)
    }
}

/// **Ce qui coiffe la grille** (décision 12 de `panneau-d-ajout-vue-finale.md`) :
/// la barre de sélection pendant une sélection, sinon « Sélectionner » dès que
/// la grille montre des médias — le chemin VISIBLE de la sélection multiple
/// (#9683), l'appui long n'en étant pas le seul. En feuille, le verbe de l'hôte
/// remplace l'un et l'autre. `body` rend exactement un cas de cette loi.
nonisolated enum RecentMediaStripHeader: Equatable {
    case none
    case selectionBar
    case selectButton

    static func of(confirmsWithHostVerb: Bool, selectionActive: Bool, gridShown: Bool) -> RecentMediaStripHeader {
        if confirmsWithHostVerb { return .none }
        if selectionActive { return .selectionBar }
        return gridShown ? .selectButton : .none
    }
}
