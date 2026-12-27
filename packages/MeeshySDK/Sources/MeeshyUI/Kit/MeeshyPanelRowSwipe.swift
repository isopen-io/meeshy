import UIKit

/// **Une ligne à actions se glisse avant de changer d'onglet.** Dans une page du panneau, le glissé des pages prenait le
/// doigt : les actions d'une ligne (« Supprimer ») ne se découvraient jamais. Le geste des pages attend que celui de la
/// ligne se désiste, ce qu'il fait aussitôt vers un bord sans action : l'onglet change alors comme avant.
@MainActor
enum MeeshyPanelRowSwipe {
    struct Pair {
        let row: UIPanGestureRecognizer
        let pages: UIPanGestureRecognizer
    }

    /// Les glissés qu'une liste porte en plus de son défilement : ceux de ses lignes.
    static func swipes(of list: UIScrollView) -> [UIPanGestureRecognizer] {
        (list.gestureRecognizers ?? []).compactMap { $0 as? UIPanGestureRecognizer }.filter { $0 !== list.panGestureRecognizer }
    }

    /// `scrolls` : les listes sous le doigt, de la plus proche à celle qui tient les pages.
    static func pairs(in scrolls: [UIScrollView]) -> [Pair] {
        guard let list = scrolls.first else { return [] }
        return scrolls.dropFirst().flatMap { pages in swipes(of: list).map { Pair(row: $0, pages: pages.panGestureRecognizer) } }
    }

    static func goesFirst(in scrolls: [UIScrollView]) {
        pairs(in: scrolls).forEach { $0.pages.require(toFail: $0.row) }
    }
}
