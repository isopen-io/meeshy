import Foundation
import MeeshySDK

/// **Ce que l'appareil tient d'un message hors de la base part avec lui**
/// (#26334) : favori, versions d'avant, écoute, citation d'un brouillon, aperçu
/// de liste, notification affichée, caches. Le fil ouvert, lui, l'apprend de la
/// base (`Notification.departedMessageIds`).
@MainActor
struct MessageLifetimeWithdrawal {
    var starred: StarredMessagesStore = .shared
    var drafts: DraftStore = .shared
    var versions: EditHistoryStore = .shared
    var silence: @MainActor (String) -> Void = { ConversationAudioCoordinator.shared.messageLeft($0) }
    var previews: @MainActor (Set<String>) -> Void = { ConversationListPreviewLoader.withdrawFromAllLive($0) }
    var banners: @MainActor (Set<String>) -> Void = { departed in
        NotificationActionHandler.removeDeliveredNotifications(matching: { payload in
            departed.contains((payload["messageId"] as? String) ?? "")
        })
    }
    var caches: @MainActor ([DepartedMessage]) async -> Void = { await DepartedMessageCaches().withdraw($0) }

    func withdraw(_ departed: [DepartedMessage]) async {
        let left = departed.idsByConversation
        let ids = left.values.reduce(into: Set<String>()) { all, some in all.formUnion(some) }
        guard !ids.isEmpty else { return }
        starred.removeDeparted(ids)
        for messageId in ids {
            if versions.hasHistory(for: messageId) { versions.removeHistory(for: messageId) }
            silence(messageId)
        }
        previews(ids)
        banners(ids)
        for (conversationId, messageIds) in left { forgetQuote(of: messageIds, in: conversationId) }
        await caches(departed)
    }

    private func forgetQuote(of messageIds: Set<String>, in conversationId: String) {
        guard let quoted = drafts.load(for: conversationId)?.replyToId, messageIds.contains(quoted) else { return }
        drafts.clearReplyReference(conversationId: conversationId)
    }
}
