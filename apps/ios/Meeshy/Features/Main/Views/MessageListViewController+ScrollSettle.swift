// apps/ios/Meeshy/Features/Main/Views/MessageListViewController+ScrollSettle.swift

import UIKit
import MeeshySDK

//
// La fin d'une passe de défilement vers un message — extraite de
// `MessageListViewController` (hors budget de taille, interdit d'ajout) pour
// que #9907 puisse y poser l'appui long d'une pièce sans grossir le fichier.
//

extension MessageListViewController {

    /// Fin d'une passe : la loi tranche — posé (flash), re-visée (nouvelle
    /// animation, budget décrémenté), ou abandon (flash sur place, la cible
    /// est de toute façon à l'écran ou presque).
    func verifyScrollSettleTarget() {
        guard var target = scrollSettleTarget else { return }
        // L'index vient de l'INSTANTANÉ, qui peut devancer ce que la collection
        // a ingéré (fenêtre appliquée pendant l'animation) : `scrollToItem` sur
        // un index pas encore matérialisé lève une exception. Même garde que
        // `beginVerifiedScroll`.
        guard let dataSource,
              let indexPath = dataSource.indexPath(for: .message(localId: target.localId)),
              collectionView.numberOfSections > 0,
              indexPath.item < collectionView.numberOfItems(inSection: 0),
              let attrs = collectionView.layoutAttributesForItem(at: indexPath)
        else {
            // Cible sortie du snapshot (changement de fenêtre) — le chemin
            // parent (jumpToQuotedMessage) reprendra avec son propre trigger.
            scrollSettleTarget = nil
            return
        }
        let desired = ScrollToMessageSettleLaw.centeredOffsetY(
            itemFrame: attrs.frame,
            boundsHeight: collectionView.bounds.height,
            contentHeight: collectionView.contentSize.height,
            topContentInset: collectionView.contentInset.top,
            bottomContentInset: collectionView.contentInset.bottom
        )
        switch ScrollToMessageSettleLaw.verdict(
            currentOffsetY: collectionView.contentOffset.y,
            desiredOffsetY: desired,
            passesRemaining: target.passesRemaining
        ) {
        case .settled, .giveUp:
            scrollSettleTarget = nil
            isIntentionalProgrammaticScroll = false
            captureSceneLockAnchor()
            flashCell(at: indexPath, strong: target.strong)
        case .correct:
            target.passesRemaining -= 1
            scrollSettleTarget = target
            isIntentionalProgrammaticScroll = true
            collectionView.scrollToItem(at: indexPath, at: .centeredVertically, animated: true)
            scheduleScrollSettleFallback()
        }
    }

    /// Démarre une visée vérifiée vers `localId` (déjà résolu, présent dans le
    /// snapshot à `indexPath`). Le flash n'est plus émis à l'AVEUGLE sur un
    /// délai — il part à la POSE vérifiée, quand la cellule est réellement là.
    func beginVerifiedScroll(toLocalId localId: String, at indexPath: IndexPath, strong: Bool) {
        // L'index vient du SNAPSHOT (`dataSource.snapshot()`), qui peut être
        // en avance sur ce que la collection view a déjà INGÉRÉ (apply en
        // vol) : `scrollToItem` sur un index pas encore matérialisé lève une
        // NSInternalInconsistencyException. Le trigger parent re-visera une
        // fois la fenêtre posée — même contrat que la cible absente.
        guard collectionView.numberOfSections > 0,
              indexPath.item < collectionView.numberOfItems(inSection: 0) else { return }
        beginIntentionalProgrammaticScroll()
        scrollSettleTarget = ScrollToMessageSettleLaw.PendingTarget(localId: localId, strong: strong)
        collectionView.scrollToItem(at: indexPath, at: .centeredVertically, animated: true)
        scheduleScrollSettleFallback()
    }

    /// Filet du no-op : un `scrollToItem(animated: true)` DÉJÀ à l'offset
    /// cible ne livre jamais `scrollViewDidEndScrollingAnimation`. Si l'offset
    /// n'a pas bougé d'ici là (aucune animation n'a démarré), la vérification
    /// se joue ici ; s'il a bougé, l'animation vit encore et son épilogue
    /// (`scrollViewDidEndScrollingAnimation`) s'en charge.
    func scheduleScrollSettleFallback() {
        let capturedOffsetY = collectionView.contentOffset.y
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
            guard let self, self.scrollSettleTarget != nil else { return }
            guard !self.collectionView.isDragging, !self.collectionView.isDecelerating else { return }
            guard abs(self.collectionView.contentOffset.y - capturedOffsetY) < 0.5 else { return }
            self.verifyScrollSettleTarget()
        }
    }
}
