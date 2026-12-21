import Foundation
import MeeshySDK

/// Où vivent les drapeaux de langue d'un groupe en Script et en Focal (#24663), et quelles rangées se
/// redessinent quand ils se déplacent. Les règles pures sont dans `MessageGroupRules` ; ce type les branche
/// sur ce que le fil connaît : la fenêtre affichée, le store et les traductions servies par la conversation.
@MainActor
enum MessageGroupFlagCarrier {

    /// Le porteur est le DERNIER membre traduisible du groupe, lu sur la fenêtre AFFICHÉE (même source que
    /// `isLastInGroup`). Un membre est traduisible quand la bulle lui monterait des drapeaux : des traductions
    /// servies (texte ou audio), et ni supprimé ni emoji seul (`BubbleContent.translation`).
    static func carries(
        localId: String,
        prep: MessageListSnapshotPrep?,
        store: MessageStore,
        viewModel: ConversationViewModel?,
        currentUserId: String
    ) -> Bool {
        let window = MessageRowGrouping.displayedWindow(of: localId, prep: prep, store: store)
        guard let index = window.index else { return true }
        return MessageGroupRules.carriesGroupLanguageFlags(at: index, in: window.records) { record in
            guard record.deletedAt == nil, let viewModel,
                  let message = store.domainMessage(for: record.localId, currentUserId: currentUserId) else { return false }
            let hasTranslations = !UnencryptedMessageGate.translations(of: message, in: viewModel).isEmpty
                || !UnencryptedMessageGate.translatedAudios(of: message, in: viewModel).isEmpty
            return hasTranslations && BubbleContent.emojiOnlyResult(of: message) == .notEmojiOnly
        }
    }

    /// #25457 — ce que la QUEUE d'un groupe porte et qui la quitte quand un message du même groupe arrive :
    /// le (+) d'ajout de réaction (dernier message REÇU, dans les deux modes) et, en Script et Focal, les
    /// drapeaux du groupe. C'est ce passage que `MessageGroupFlagHandoff` accompagne : l'ancien porteur les
    /// efface sur place pendant que l'arrivée monte, et la hauteur qu'il rend ne fait plus sauter le fil.
    static func carriesAccessories(
        localId: String,
        prep: MessageListSnapshotPrep?,
        store: MessageStore,
        viewModel: ConversationViewModel?,
        currentUserId: String,
        usesFlatRow: Bool
    ) -> Bool {
        isLastReceived(localId: localId, lastReceived: store.messages.last { $0.senderId != currentUserId }?.localId)
            || (usesFlatRow && carries(localId: localId, prep: prep, store: store, viewModel: viewModel, currentUserId: currentUserId))
    }

    /// Les drapeaux du groupe d'une rangée (rendus à la rangée plate), après avoir noté au passage de porteur
    /// ce qu'il doit suivre : drapeaux ET (+) d'ajout de réaction (#25457).
    static func noted(localId: String, isLastReceived: Bool, in list: MessageListViewController) -> Bool {
        let flags = carries(localId: localId, prep: list.lastSnapshotPrep, store: list.store,
                            viewModel: list.conversationViewModel, currentUserId: list.currentUserId)
        _ = list.arrivalMotion.flagHandoff.note(localId: localId, carriesFlags: isLastReceived || (list.readingMode.usesFlatRow && flags))
        return flags
    }

    /// Le dernier message REÇU de la fenêtre porte le (+), comme `lastReceivedMessageId` ; aucun reçu, aucun porteur.
    nonisolated static func isLastReceived(localId: String, lastReceived: String?) -> Bool {
        lastReceived.map { $0 == localId } ?? false
    }

    /// Une traduction qui arrive peut DÉPLACER les drapeaux du groupe : l'ancien porteur se redessine avec le
    /// nouveau. Seuls les visibles seront reconfigurés, et la suite d'un auteur reste courte.
    static func redrawLocalIds(_ localIds: [String], in store: MessageStore) -> [String] {
        let touched = localIds.compactMap { store.index(of: $0) }
        let scope = MessageGroupRules.redrawScope(touching: touched, in: store.messages).map(\.localId)
        let known = Set(scope)
        return scope + localIds.filter { !known.contains($0) }
    }
}
