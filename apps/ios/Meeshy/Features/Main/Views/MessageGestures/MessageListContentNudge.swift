import UIKit

/// **Faire descendre le fil d'une distance** (#25182) : la place que la barre
/// armée de l'appui long réclame au-dessus de la bulle tenue
/// (`QuickReactionBarPlacement.roomShortfall`). La conversation la demande, le
/// fil l'exécute et rend la distance RÉELLEMENT parcourue — au plus ancien
/// message, il ne descend que de ce qui reste — pour que la barre suive la
/// bulle et non la demande.
///
/// `token` distingue deux demandes de même distance : le pont ne rejoue une
/// demande qu'une fois.
struct MessageListContentNudge: Equatable {
    let token: Int
    let distance: CGFloat

    /// Dans le fil inversé, augmenter `contentOffset.y` fait descendre les
    /// bulles à l'écran. La distance se borne à ce que le fil peut encore
    /// parcourir, et ne remonte jamais le fil.
    static func applicableDistance(requested: CGFloat, currentOffset: CGFloat, maxOffset: CGFloat) -> CGFloat {
        guard requested > 0 else { return 0 }
        return max(0, min(requested, maxOffset - currentOffset))
    }

    /// Exécute la descente sur le fil et rend la distance parcourue.
    /// Défilement programmatique, animé : la barre et la bulle arrivent ensemble ;
    /// toute visée vérifiée en cours cède.
    @MainActor
    func perform(on list: MessageListViewController) -> CGFloat {
        guard list.isViewLoaded, let cv = list.collectionView else { return 0 }
        let maxOffset = max(-cv.adjustedContentInset.top, cv.contentSize.height + cv.adjustedContentInset.bottom - cv.bounds.height)
        let current = cv.contentOffset.y
        let applied = Self.applicableDistance(requested: distance, currentOffset: current, maxOffset: maxOffset)
        guard applied > 0 else { return 0 }
        list.beginIntentionalProgrammaticScroll()
        list.scrollSettleTarget = nil
        cv.setContentOffset(CGPoint(x: cv.contentOffset.x, y: current + applied), animated: true)
        return applied
    }
}

