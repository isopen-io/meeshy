import Foundation
import os

/// Un message arrive pour une conversation que la liste ne porte pas encore (#26643) : un direct tout neuf, un groupe
/// où l'on vient d'être ajouté, une ligne qu'une synchronisation a manquée.
///
/// Le delta de liste la rend, avec tout ce qui a changé d'autre, en une requête qui serait partie de toute façon. La
/// fiche ne se lit que s'il s'est tu : panne, anti-rafale, synchronisation déjà en cours, ou liste encore vide (son delta
/// relirait tout depuis l'époque). Le delta n'escalade pas ici vers le plein : cette voie retient la file des messages.
struct UnlistedConversationArrival: Sendable {
    let engine: ConversationSyncEngine
    let conversationId: String

    func list(listIsHeld: Bool) async {
        if listIsHeld {
            _ = await engine.deltaSyncCore()
            if await isListed() { return await engine.recomputeTotalUnread() }
        }
        do {
            let row = try await engine.conversationService.getById(conversationId)
                .toConversation(currentUserId: await engine.currentUserId())
            await place(row)
            // Une ligne neuve peut porter des non-lus : le total se recalcule sans attendre
            // `conversation:unread-updated`.
            await engine.recomputeTotalUnread()
        } catch {
            ConversationSyncEngine.logger.error("[SyncEngine] Failed to fetch missing conversation \(conversationId): \(error.localizedDescription)")
        }
    }

    /// Une liste VIDE ne se relit pas du disque : app relancée ou mémoire rendue, `update` n'aurait rien à compléter et
    /// la première conversation d'un compte n'apparaîtrait pas. Elle naît alors de cette ligne, périmée d'emblée, donc
    /// relue. Tant qu'aucune lecture complète n'a abouti, l'absence ne dit pas « vide » : le premier chargement sert tout.
    private func place(_ row: MeeshyConversation) async {
        let conversations = engine.cache.conversations
        guard engine.lastFullReconcileAt != nil else {
            return await conversations.update(for: "list") { [row] + $0.filter { $0.id != row.id } }
        }
        await conversations.upsert(item: row, for: "list") { held, row in [row] + held.filter { $0.id != row.id } }
    }

    private func isListed() async -> Bool {
        let held = await engine.cache.conversations.loadIgnoringExpiry(for: "list")?.items ?? []
        return held.contains { $0.id == conversationId }
    }
}
