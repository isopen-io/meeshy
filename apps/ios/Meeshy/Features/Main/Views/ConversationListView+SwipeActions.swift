import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Swipe Actions

/// Le bord de FIN d'une rangée : archiver (ou désarchiver), puis lu / non lu.
/// Supprimer et Rendre obsolète ne se balaient pas (directive porteur,
/// #17242) : ils vivent au menu d'appui long seulement, avec leur confirmation.
nonisolated enum ConversationTrailingSwipe: Equatable, Sendable {
    case archive, unarchive, markRead, markUnread

    static func plan(isArchived: Bool, isArchiveImposed: Bool, hasUnread: Bool) -> [ConversationTrailingSwipe] {
        let archive: ConversationTrailingSwipe? = isArchived ? (isArchiveImposed ? nil : .unarchive) : .archive
        let read: ConversationTrailingSwipe = hasUnread ? .markRead : .markUnread
        return [archive, read].compactMap { $0 }
    }
}

/// Les actions de balayage d'une rangée de conversation : épingler à gauche —
/// Sourdine et Verrouiller restent au menu d'appui long (directive porteur,
/// #17242) ; le bord de fin suit `ConversationTrailingSwipe`.
/// Dans « Chats protégés », le bord de tête range aussi dans le Kernel (#26777).
/// Le view model porte les mutations.
struct ConversationSwipeActions {
    let viewModel: ConversationListViewModel
    let currentUser: MeeshyUser?
    /// « Chats protégés » est ouvert, et cet appareil sait ouvrir un Kernel.
    var offersKernel = false
    /// Demande le code du chat avant de le ranger (#26897) : la liste présente la feuille.
    var keepInKernel: (Conversation) -> Void = { _ in }

    /// Labels des swipe actions précalculés UNE fois par vie de process.
    /// Les builders ci-dessous tournent pour CHAQUE conversation à CHAQUE
    /// body pass (~99 rows × 8 labels) ; `String(localized:)` refait un
    /// lookup de bundle à chaque appel — mesurable dans la famine du main
    /// thread derrière les kills 0x8BADF00D. La langue de
    /// l'app ne change pas à chaud (redémarrage requis), des statiques sont
    /// donc sûres.
    private enum SwipeLabels {
        static let pin = String(localized: "swipe.pin")
        static let unpin = String(localized: "swipe.unpin")
        static let archive = String(localized: "swipe.archive")
        static let unarchive = String(localized: "swipe.unarchive")
        static let markRead = String(localized: "swipe.mark_read")
        static let markUnread = String(localized: "swipe.mark_unread")
    }

    func leadingSwipeActions(for conversation: Conversation) -> [SwipeAction] {
        [pinAction(for: conversation)] + (offersKernel ? [kernelAction(for: conversation)] : [])
    }

    private func kernelAction(for conversation: Conversation) -> SwipeAction {
        SwipeAction(icon: "lock.square.stack.fill", label: ConversationKernelCopy.action, color: MeeshyColors.indigo600) {
            keepInKernel(conversation)
        }
    }

    private func pinAction(for conversation: Conversation) -> SwipeAction {
        SwipeAction(
            icon: conversation.userState.isPinned ? "pin.slash.fill" : "pin.fill",
            label: conversation.userState.isPinned ? SwipeLabels.unpin : SwipeLabels.pin,
            color: MeeshyColors.pinnedBlue
        ) {
            Task { await viewModel.togglePin(for: conversation.id) }
        }
    }

    func trailingSwipeActions(for conversation: Conversation) -> [SwipeAction] {
        // Per-user archive state (same source as the list filter + `.setArchived`),
        // NOT `conversation.isActive` (server lifecycle flag) — reading it froze this
        // swipe on "Archiver". Global d'un mineur ne se désarchive pas (#9929).
        let plan = ConversationTrailingSwipe.plan(
            isArchived: conversation.userState.isArchived,
            isArchiveImposed: conversation.isArchiveImposed,
            hasUnread: conversation.userState.unreadCount > 0
        )
        let actions = plan.map { trailingAction($0, for: conversation) }
        return actions
    }

    private func trailingAction(_ kind: ConversationTrailingSwipe, for conversation: Conversation) -> SwipeAction {
        let id = conversation.id
        switch kind {
        case .archive:
            return SwipeAction(icon: "archivebox.fill", label: SwipeLabels.archive, color: MeeshyColors.warning) {
                Task { await viewModel.archiveConversation(conversationId: id) }
            }
        case .unarchive:
            return SwipeAction(icon: "tray.and.arrow.up.fill", label: SwipeLabels.unarchive, color: MeeshyColors.warning) {
                Task { await viewModel.unarchiveConversation(conversationId: id) }
            }
        case .markRead:
            return SwipeAction(icon: "envelope.open.fill", label: SwipeLabels.markRead, color: MeeshyColors.indigo400) {
                Task { await viewModel.markAsRead(conversationId: id) }
            }
        case .markUnread:
            return SwipeAction(icon: "envelope.badge.fill", label: SwipeLabels.markUnread, color: MeeshyColors.indigo400) {
                Task { await viewModel.markAsUnread(conversationId: id) }
            }
        }
    }
}
