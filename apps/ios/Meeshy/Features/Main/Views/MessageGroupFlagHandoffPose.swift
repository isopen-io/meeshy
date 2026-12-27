import MeeshyUI
import UIKit

/// #25179 — le passage des drapeaux d'un groupe, AUTOUR d'une pose du fil :
/// ce type lit le fil avant la pose, puis rend la fin de pose qui joue le
/// passage avant de rendre la main.
@MainActor
struct MessageGroupFlagHandoffPose {

    let list: MessageListViewController

    /// Tous les modes : en Bulles, la marque de la suite vit au pied du porteur et le quitte sans ce passage (#26424),
    /// mais le (+) d'ajout de réaction passe du dernier message reçu au suivant, et sa place sous la bulle avec lui (#25457).
    private var applies: Bool { list.dataSource != nil }

    /// Toutes les cellules visibles, la plus récente d'abord : un séparateur décalé glisse avec les rangées.
    private func rows() -> [MessageGroupFlagHandoffAnimator.VisibleRow] {
        list.collectionView.indexPathsForVisibleItems
            .sorted { $0.item < $1.item }
            .compactMap { indexPath in
                guard let item = list.dataSource.itemIdentifier(for: indexPath),
                      let cell = list.collectionView.cellForItem(at: indexPath) else { return nil }
                guard case .message(let localId) = item else { return (key: String(describing: item), cell: cell) }
                return (key: localId, cell: cell)
            }
    }

    func around(_ completion: @escaping () -> Void) -> () -> Void {
        guard applies else { return completion }
        let list = self.list
        list.arrivalMotion.flagHandoff.prepare(rows: rows()) { localId in
            MessageGroupFlagCarrier.carriesAccessories(
                localId: localId, prep: list.lastSnapshotPrep, store: list.store,
                viewModel: list.conversationViewModel, currentUserId: list.currentUserId,
                usesFlatRow: list.readingMode.usesFlatRow
            )
        }
        guard list.arrivalMotion.flagHandoff.isArmed else { return completion }
        return { [weak list] in
            if let list { MessageGroupFlagHandoffPose(list: list).finish() }
            completion()
        }
    }

    private func finish() {
        guard applies, list.arrivalMotion.flagHandoff.isArmed else { return }
        list.collectionView.layoutIfNeeded()
        list.arrivalMotion.flagHandoff.finish(
            rows: rows(),
            reduceMotion: MeeshyMotion.shouldReduce(
                system: UIAccessibility.isReduceMotionEnabled,
                userForced: MeeshyAccessibilityPreferences.shared.reduceMotion
            )
        )
    }
}
