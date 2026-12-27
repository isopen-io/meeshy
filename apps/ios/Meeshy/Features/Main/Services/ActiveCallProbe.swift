import Foundation
import MeeshySDK

/// **Faut-il demander à la passerelle si un appel est en cours dans ce fil ? (#26649)**
///
/// La ligne de la liste porte `activeCall`, et `conversation:updated` la tient à jour tant que le socket est ouvert.
/// La requête ne part donc que si la ligne ANNONCE un appel (une fin manquée la laisserait mentir, et rejoindre
/// demande la session complète), ou si aucune ligne à jour ne répond : fil ouvert par une notification ou un lien,
/// liste pas encore rattrapée, socket coupé.
struct ActiveCallProbe {
    var listIsCurrent: @MainActor () -> Bool = { ConversationSyncEngine.shared.listIsCurrent }
    var row: @MainActor (String) async -> Conversation? = { id in
        await CacheCoordinator.shared.conversations.loadIgnoringExpiry(for: "list")?.items.first { $0.id == id }
    }

    func isNeeded(in conversationId: String) async -> Bool {
        guard listIsCurrent(), let row = await row(conversationId) else { return true }
        return row.activeCall != nil
    }
}
