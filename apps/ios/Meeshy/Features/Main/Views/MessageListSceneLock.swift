// apps/ios/Meeshy/Features/Main/Views/MessageListSceneLock.swift

import UIKit

/// L'ancre du VERROU DE SCÈNE : la rangée du bord haut de l'écran et le
/// décalage de l'offset par rapport à elle, capturés tant que
/// l'utilisateur pilote (geste, momentum, scroll intentionnel). Loin du
/// bas, TOUT mouvement d'offset qui n'est PAS piloté est annulé
/// sur-le-champ en restaurant cette ancre — quel que soit le mécanisme
/// du saut (re-hosting qui repasse par la hauteur estimée, clamp d'un
/// contentSize transitoirement effondré, corrections du solveur
/// self-sizing : tous reproduits au simulateur, aucun
/// compensable à sa source car le chemin self-resizing des cellules
/// hosting ne traverse aucun hook du layout). C'est la loi du ROULEAU :
/// la scène n'appartient qu'au doigt.
@MainActor
final class MessageListSceneLock {
    private var anchor: (item: MessageListItem, offsetDelta: CGFloat)?

    /// Une `deinit` isolée au MainActor tue xctest au démontage (Swift #85663) : celle-ci ne l'est pas.
    nonisolated deinit {}

    /// `visibleIndexPaths` : l'inventaire déjà lu par l'appelant, `nil` ⇒ lecture interne.
    func capture(
        in collectionView: UICollectionView,
        dataSource: UICollectionViewDiffableDataSource<MessageListSection, MessageListItem>?,
        visibleIndexPaths: [IndexPath]?
    ) {
        // Appelé à CHAQUE frame de défilement : une seule lecture d'attributs
        // par cellule visible (le `max(by:)` en relisait deux par comparaison,
        // soit ~2·n·log n par frame).
        var topIndexPath: IndexPath?
        var topAttributes: UICollectionViewLayoutAttributes?
        for indexPath in visibleIndexPaths ?? collectionView.indexPathsForVisibleItems {
            guard let attributes = collectionView.layoutAttributesForItem(at: indexPath) else { continue }
            if let current = topAttributes, attributes.frame.minY <= current.frame.minY { continue }
            topIndexPath = indexPath
            topAttributes = attributes
        }
        guard let dataSource,
              let topIndexPath,
              let attrs = topAttributes,
              let item = dataSource.itemIdentifier(for: topIndexPath)
        else {
            anchor = nil
            return
        }
        anchor = (item, collectionView.contentOffset.y - attrs.frame.minY)
    }

    /// Restaure l'ancre si la scène a bougé sans pilote (> 2 pt). Sans
    /// animation — le rouleau ne rebondit pas.
    func enforce(
        on collectionView: UICollectionView,
        dataSource: UICollectionViewDiffableDataSource<MessageListSection, MessageListItem>?
    ) {
        guard let anchor, let dataSource,
              let indexPath = dataSource.indexPath(for: anchor.item),
              let attrs = collectionView.layoutAttributesForItem(at: indexPath)
        else { return }
        let target = max(0, attrs.frame.minY + anchor.offsetDelta)
        guard abs(collectionView.contentOffset.y - target) > 2 else { return }
        collectionView.setContentOffset(CGPoint(x: 0, y: target), animated: false)
    }
}
