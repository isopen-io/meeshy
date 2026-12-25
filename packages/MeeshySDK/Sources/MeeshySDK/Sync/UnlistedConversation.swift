import Foundation
import os

/// **Une conversation que cet appareil ne liste pas encore** : un message privé
/// tout neuf, un groupe où l'on vient d'être ajouté, une ligne que `fullSync()`
/// a manquée. Sa ligne entière se relit au serveur et se pose en tête, sans
/// attendre le prochain rafraîchissement.
struct UnlistedConversation {
    private let engine: ConversationSyncEngine

    init(engine: ConversationSyncEngine) {
        self.engine = engine
    }

    func insertAtTop(_ conversationId: String) async {
        do {
            let served = try await ConversationService.shared.getById(conversationId)
            let userId = await engine.currentUserId()
            let row = served.toConversation(currentUserId: userId)
            await engine.cache.conversations.update(for: "list") { conversations in
                // Un second message de la même conversation a pu la poser avant.
                [row] + conversations.filter { $0.id != row.id }
            }
            // La ligne arrive avec ses non-lus : la pastille du bouton retour
            // les compte sans attendre `conversation:unread-updated`.
            await engine.recomputeTotalUnread()
        } catch {
            ConversationSyncEngine.logger.error("[SyncEngine] Failed to fetch missing conversation \(conversationId): \(error.localizedDescription)")
        }
    }
}
