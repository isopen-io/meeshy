import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI
import os

// La pose du snapshot du fil (#10758).
extension MessageListViewController {

    // `internal` (pas `private`) depuis `+UnreadSeparator.swift` (#7222), qui rejoue la pose au premier gel de frontière (`bindUnreadSeparator`).
    func applySnapshot(reconfigure: SnapshotReconfigureScope = .changedRecords) {
        // VEILLE (#3947) : on sort AVANT la préparation, qui coûte O(n) ; le réveil réapplique `.allItems`.
        guard rendersThread else { return }
        let _spState = PerfSignpost.signposter.beginInterval("applySnapshot")
        defer { PerfSignpost.signposter.endInterval("applySnapshot", _spState) }
        let _buildState = PerfSignpost.signposter.beginInterval("snapshot.build", id: PerfSignpost.signposter.makeSignpostID())
        var snapshot = NSDiffableDataSourceSnapshot<MessageListSection, MessageListItem>()
        snapshot.appendSections([.main])
        let prep = snapshotPrep()
        let messageItems = prep.messageItems
        let showTyping = !(conversationViewModel?.typingParticipants.isEmpty ?? true)
        let items: [MessageListItem] = itemsWithUnreadSeparator(
            showTyping ? [.typingIndicator] + prep.bodyItems : prep.bodyItems
        )
        snapshot.appendItems(items, toSection: .main)
        // Seuls les items DÉJÀ présents se reconfigurent : reconfigurer un identifiant que ce même apply INSÈRE peut faire disparaître la bulle fraîche.
        let previousItems = Set(dataSource.snapshot().itemIdentifiers)
        let rosterFingerprint = typingRosterFingerprint()
        let startFingerprint = (conversationViewModel?.currentConversationName ?? "")
            + "|" + (prep.oldestLocalId ?? "")
        var itemsToReconfigure = MessageListSnapshotPrep.reconfigureCandidates(
            scope: reconfigure,
            items: items,
            previousItems: previousItems,
            records: store.messages,
            baseline: lastReconfigureBaseline,
            typingRosterChanged: showTyping && rosterFingerprint != lastTypingRosterFingerprint,
            conversationStartChanged: startFingerprint != lastConversationStartFingerprint
        )
        itemsToReconfigure = stickerFusions.rows(addedTo: itemsToReconfigure, previousItems: previousItems)
        // §4.7ter : aucun reconfigure global pendant le geste, tous modes ; la BASE du diff n'avance pas pendant le report, le flush (`flushDeferredReconfigureAtSettle`) retrouve tout le delta.
        let isDeferringReconfigure = !itemsToReconfigure.isEmpty && (collectionView.isDragging || collectionView.isDecelerating)
        if isDeferringReconfigure {
            hasDeferredGlobalReconfigure = true
            // #4022 : `.allItems` domine toujours ; `.items` s'ACCUMULE (union) au lieu d'être jeté.
            switch reconfigure {
            case .allItems:
                deferredReconfigureScope = .allItems
            case .items(let ids):
                if case .items(let pending) = deferredReconfigureScope {
                    deferredReconfigureScope = .items(pending.union(ids))
                } else if deferredReconfigureScope != .allItems {
                    deferredReconfigureScope = .items(ids)
                }
            case .changedRecords:
                break
            }
            itemsToReconfigure = []
        } else {
            lastReconfigureBaseline = MessageListSnapshotPrep.baseline(of: store.messages)
            stickerFusions.settle()
            lastTypingRosterFingerprint = rosterFingerprint
            lastConversationStartFingerprint = startFingerprint
        }
        reconfigureVisibleItems(itemsToReconfigure, in: &snapshot)
        arrivalMotion.arm(previous: previousSnapshotCount == 0 ? [] : previousItems, newestFirst: messageItems, store: store,
                          landing: MessageSendLanding.Site(senderId: currentUserId, list: collectionView, usesFlatRow: readingMode.usesFlatRow))
        let shouldAutoScroll = noteArrival(messageItems: messageItems, previousItems: previousItems, showTyping: showTyping)
        PerfSignpost.signposter.endInterval("snapshot.build", _buildState)
        // ROULEAU: aucune animation d'insertion ni de suppression; seule l'entrée du dernier arrivé se joue sur SA cellule (#11223).
        noteDeletionCompensation(removing: previousItems.subtracting(Set(items)))
        let probe = SnapshotApplyProbe(conversationId: store.conversationId, messageCount: messageItems.count)
        applyToDataSource(snapshot) { [weak self] in
            probe.end()
            self?.finishSnapshotApply(shouldAutoScroll: shouldAutoScroll)
        }
    }

    /// Mémoïsation par empreinte (#4944) : la préparation ne dépend que de la composition de la fenêtre, jamais d'un événement de contenu.
    func snapshotPrep() -> MessageListSnapshotPrep {
        let (combinations, openings, revisions) = (stickerFusions.combinations, stickerFusions.openings(viewerId: currentUserId), stickerFusions.revisions)
        let fingerprint = MessageListSnapshotPrep.Fingerprint(records: store.messages, combinations: combinations, openings: openings, revisions: revisions)
        if let memo = lastSnapshotPrep, memo.fingerprint == fingerprint { return memo }
        let prep = MessageListSnapshotPrep(records: store.messages, calendar: .current, combinations: combinations, openings: openings, revisions: revisions)
        stickerFusions.note(from: lastSnapshotPrep?.fusions ?? [:], to: prep.fusions, citedBy: store.messages)
        lastSnapshotPrep = prep
        snapshotPrepBuildsForTesting += 1
        return prep
    }

    /// Jamais de reconfigure HORS ÉCRAN: la hauteur retomberait à l'estimée et le contentSize s'effondrerait; la prochaine réalisation relit le record frais.
    func reconfigureVisibleItems(
        _ itemsToReconfigure: [MessageListItem],
        in snapshot: inout NSDiffableDataSourceSnapshot<MessageListSection, MessageListItem>
    ) {
        guard !itemsToReconfigure.isEmpty else { return }
        let visibleItems = Set(
            collectionView.indexPathsForVisibleItems.compactMap { dataSource.itemIdentifier(for: $0) }
        )
        let visibleToReconfigure = itemsToReconfigure.filter { visibleItems.contains($0) }
        if !visibleToReconfigure.isEmpty {
            snapshot.reconfigureItems(visibleToReconfigure)
        }
    }

    /// Un message est NOUVEAU quand le compte des messages (jamais la cellule typing) croît et que le plus récent change ; un item réinséré par un retry n'en est pas un. Rend si le fil doit suivre.
    func noteArrival(
        messageItems: [MessageListItem],
        previousItems: Set<MessageListItem>,
        showTyping: Bool
    ) -> Bool {
        let newCount = messageItems.count
        let delta = newCount - previousSnapshotCount
        let newestItem = messageItems.first
        let hasGenuinelyNewMessages = delta > 0
            && previousSnapshotCount > 0
            && newestItem != previousNewestItem
            && newestItem.map { !previousItems.contains($0) } ?? false
        let newestRecord: MessageRecord? = {
            guard case .message(let localId) = newestItem else { return nil }
            return store.message(for: localId)
        }()
        let newestIsOwnMessage = newestRecord?.senderId == currentUserId
        let shouldAutoScroll = MessageSendLanding.followsThread(
            arrived: hasGenuinelyNewMessages,
            typingAppeared: showTyping && !previouslyShowedTyping,
            isLocalSend: newestRecord.map {
                MessageSendLanding.isLocalSend(senderId: $0.senderId, viewerId: currentUserId, state: $0.state)
            } ?? false,
            isNearBottom: isCurrentlyNearBottom,
            isFingerDown: collectionView.isTracking,
            isCoasting: collectionView.isDragging || collectionView.isDecelerating
        )
        if hasGenuinelyNewMessages && !isCurrentlyNearBottom && !newestIsOwnMessage {
            pendingUnreadCount += delta
            onNewMessagesBadge?(pendingUnreadCount)
        }
        previousSnapshotCount = newCount
        previousNewestItem = newestItem
        previouslyShowedTyping = showTyping
        return shouldAutoScroll
    }

    func finishSnapshotApply(shouldAutoScroll: Bool) {
        updateStickyDayLabel()
        applyFocalPerspectiveToVisibleCells()
        if !store.isUserScrolling {
            syncFocalFocusDetails()
            adoptRowHeightEstimateIfWorthwhile()
        }
        if shouldAutoScroll {
            scrollToBottom(animated: false)
        }
    }

    func flushDeferredReconfigureAtSettle() {
        if hasDeferredGlobalReconfigure {
            hasDeferredGlobalReconfigure = false
            deferredTargetedReconfigureIds.removeAll()
            let scope = deferredReconfigureScope
            deferredReconfigureScope = .changedRecords
            applySnapshot(reconfigure: scope)
            return
        }
        guard !deferredTargetedReconfigureIds.isEmpty else { return }
        let ids = deferredTargetedReconfigureIds
        deferredTargetedReconfigureIds.removeAll()
        reconfigureMessages(serverIds: ids)
    }
}
