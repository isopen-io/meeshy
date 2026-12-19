import Foundation

extension ConversationSyncEngine {
    public func forgetOpenedViewOnce(conversationId: String, messageId: String) async { await cache.eraseMessageContent(
        .openedViewOnce(at: Date()), messageId: messageId, conversationId: conversationId) }
}
