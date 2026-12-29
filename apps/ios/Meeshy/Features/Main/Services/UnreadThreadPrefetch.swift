import Foundation
import MeeshySDK

/// Les fils non lus rapportés pendant une fenêtre d'arrière-plan : chacun depuis la fin de ce que l'appareil détient,
/// pas par sa fenêtre de trente messages (#26651). Un cache frais ne se relit pas, et un fil dont la ligne ne nomme
/// aucun dernier message garde la lecture d'avant.
nonisolated struct UnreadThreadPrefetch: Sendable {
    static let limit = 10

    let engine: any ConversationSyncEngineProviding
    let holdsFreshWindow: @Sendable @concurrent (_ conversationId: String) async -> Bool

    @concurrent
    func run(over conversations: [MeeshyConversation]) async {
        for conversation in conversations.filter({ $0.userState.unreadCount > 0 }).prefix(Self.limit) {
            guard !Task.isCancelled else { return }
            guard let latest = conversation.lastMessageId else {
                await engine.ensureMessages(for: conversation.id)
                continue
            }
            if await holdsFreshWindow(conversation.id) { continue }
            await engine.ensureMessages(for: conversation.id, holding: latest)
        }
    }

    @Sendable @concurrent
    static func cacheIsFresh(conversationId: String) async -> Bool {
        guard case .fresh = await CacheCoordinator.shared.messages.load(for: conversationId) else { return false }
        return true
    }
}
