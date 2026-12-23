import MeeshySDK
import UIKit

/// La réserve basse du fil (repère renversé : le bas à l'écran est le HAUT du flux), et où le fil se pose quand la
/// part du clavier change (#26168). Le fil court derrière le clavier, comme derrière le panneau d'ajout.
nonisolated struct MessageListBottomReserve: Equatable {
    let inset: CGFloat
    /// `nil` : la position ne se touche pas.
    let offsetY: CGFloat?

    init(composer: CGFloat, keyboard: CGFloat, previousKeyboard: CGFloat, previousInset: CGFloat,
         offsetY: CGFloat, isScrolling: Bool) {
        inset = composer + keyboard
        let step = keyboard - previousKeyboard
        guard step != 0, !isScrolling else {
            self.offsetY = nil
            return
        }
        let restsAtBottom = abs(offsetY + previousInset) < 1
        self.offsetY = restsAtBottom ? -(composer + keyboard) : offsetY - step
    }

    /// Une rangée tout entière sous la réserve : montée, mais cachée par la barre, le panneau ou le clavier.
    static func hides(rowMaxY: CGFloat, offsetY: CGFloat, inset: CGFloat) -> Bool {
        rowMaxY <= offsetY + inset
    }

    @MainActor
    static func apply(composer: CGFloat, keyboard: CGFloat, to list: MessageListCollectionView?, transition: ListInsetTransition?) {
        guard let list else { return }
        let reserve = Self(composer: composer, keyboard: keyboard, previousKeyboard: list.keyboardCover,
                           previousInset: list.contentInset.top, offsetY: list.contentOffset.y,
                           isScrolling: list.isTracking || list.isDecelerating)
        list.keyboardCover = keyboard
        guard list.contentInset.top != reserve.inset else { return }
        guard let transition else { return reserve.pose(on: list) }
        UIView.animate(withDuration: transition.duration, delay: 0,
                       options: [transition.curve, .beginFromCurrentState, .allowUserInteraction],
                       animations: { [weak list] in
                           guard let list else { return }
                           reserve.pose(on: list)
                       })
    }

    @MainActor
    private func pose(on list: MessageListCollectionView) {
        list.contentInset.top = inset
        list.verticalScrollIndicatorInsets.top = inset
        if let offsetY { list.contentOffset.y = offsetY }
    }
}

/// **Un message caché n'est pas lu** (#26168) : UIKit « affiche » derrière le clavier, le panneau ou la barre des rangées
/// que personne ne voit. Couverte tout entière, une rangée sort du suivi de lecture ; découverte, elle y revient.
@MainActor
struct MessageListHiddenRows {
    let list: UICollectionView

    func shows(_ indexPath: IndexPath) -> Bool {
        guard let row = list.layoutAttributesForItem(at: indexPath)?.frame else { return true }
        return !MessageListBottomReserve.hides(rowMaxY: row.maxY, offsetY: list.contentOffset.y, inset: list.contentInset.top)
    }

    func sync(_ seen: inout SeenMessageAccumulator, at now: Int, serverId: (IndexPath) -> String?) {
        for indexPath in list.indexPathsForVisibleItems {
            guard let id = serverId(indexPath) else { continue }
            if shows(indexPath) { seen.uncovered(id, at: now) } else { seen.covered(id) }
        }
    }
}
