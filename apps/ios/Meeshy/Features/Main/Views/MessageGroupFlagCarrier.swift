import Foundation
import MeeshySDK

/// Où vit l'action de traduction d'un groupe, en bulles (#26424) comme en Script et en Focal (#24663), et quelles
/// rangées se redessinent quand elle se déplace. Les règles pures sont dans `MessageGroupRules` ; ce type les branche
/// sur ce que le fil connaît : la fenêtre affichée, le store et les traductions servies par la conversation.
@MainActor
enum MessageGroupFlagCarrier {

    /// Le porteur est le DERNIER membre traduisible du groupe, lu sur la fenêtre AFFICHÉE (même source que
    /// `isLastInGroup`). Un membre est traduisible quand il a une action de traduction à proposer (#26314), jugée
    /// sur ce que sa cellule lit : le clair de cet appareil pour un message chiffré de bout en bout (#26424).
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
            action(of: record, store: store, viewModel: viewModel, currentUserId: currentUserId) != .none
        }
    }

    /// La marque de la suite que porte cette rangée, quand elle dit la demande d'un AUTRE membre (#26433) ; `nil` : elle dit
    /// l'action du porteur. La loi est `TranslationSuite` ; la suite entière ne se lit que si un autre membre a de quoi dire.
    static func mark(
        borneBy localId: String,
        prep: MessageListSnapshotPrep?,
        store: MessageStore,
        viewModel: ConversationViewModel?,
        currentUserId: String
    ) -> TranslationSuite.Mark? {
        let window = MessageRowGrouping.displayedWindow(of: localId, prep: prep, store: store)
        guard let index = window.index, let viewModel else { return nil }
        let suite = MessageGroupRules.members(endingAt: index, in: window.records)
        guard suite.dropFirst().contains(where: { viewModel.translationsUnderWay[messageId(of: $0)]?.hasNews == true }) else { return nil }
        let members = suite.reversed().map { record in
            TranslationSuite.Member(
                id: messageId(of: record), action: action(of: record, store: store, viewModel: viewModel, currentUserId: currentUserId))
        }
        guard let mark = TranslationSuite.mark(of: members), mark.bearer == messageId(of: window.records[index]),
              mark.about != mark.bearer else { return nil }
        return mark
    }

    private static func messageId(of record: MessageRecord) -> String { record.serverId ?? record.localId }

    /// Ce que la marque de ce membre propose au lecteur, demandes comprises ; `.none` pour un message supprimé, protégé ou
    /// lisible, et pour un vocal dont le lecteur offre déjà la langue.
    private static func action(
        of record: MessageRecord, store: MessageStore, viewModel: ConversationViewModel?, currentUserId: String
    ) -> TranslationAction {
        guard record.deletedAt == nil, let viewModel,
              var message = store.domainMessage(for: record.localId, currentUserId: currentUserId) else { return .none }
        ThreadVisitState.applyDeviceClear(to: &message, from: viewModel)
        return VoiceTranslationMark.shown(for: message, in: viewModel)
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

    /// Les drapeaux du groupe d'une rangée (rendus à la bulle comme à la rangée plate), après avoir noté au passage de porteur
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
