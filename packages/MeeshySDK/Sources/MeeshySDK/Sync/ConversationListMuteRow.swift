import Combine
import Foundation

/// LA LIGNE MUETTE (#25185) — « Talkie Un : » et plus rien après.
///
/// Une ligne NOMME son dernier message (`lastMessageId`) mais n'en garde plus
/// rien qui se dise : aperçu vide, ni épingle, ni pièce jointe, ni sticker, ni
/// appel, ni événement système, ni protection. Le composeur n'a alors que
/// l'auteur à rendre. Le cas nominal est un message position-seule, dont
/// l'aperçu est vide par construction et que seule l'épingle décrit.
///
/// Une telle ligne ne se corrige pas d'elle-même : le cache la grave, donc elle
/// survit au démarrage à froid, et `/sync` ne sert pas l'aperçu, donc le delta
/// ne la relit que si l'activité de la conversation bouge (#7787).
///
/// Elle se répare au chargement depuis le message lui-même quand le cache des
/// messages le tient : la facette COMPLÈTE de ce message (`survivorFacet`, la
/// même que celle d'un survivant de suppression) remplace le groupe dépouillé —
/// le lieu d'une position, la pièce jointe qui fait dire « 🎤 Message vocal ·
/// 0:08 », le sticker. Sans le message en cache, la ligne reste telle quelle
/// jusqu'au plein suivant, qui la relit par la route riche.
enum ConversationListMuteRow {

    /// Une ligne qui nomme un message et n'en garde rien de dicible.
    static func isMute(_ row: MeeshyConversation) -> Bool {
        guard row.lastMessageId != nil,
              (row.lastMessagePreview ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              row.lastMessageLocation == nil,
              row.lastMessageAttachments.isEmpty,
              row.lastMessageAttachmentCount == 0,
              !row.lastMessageIsViewOnce,
              !row.lastMessageIsBlurred
        else { return false }
        guard let nature = row.lastMessageNature else { return true }
        return nature.sticker == nil && nature.callSummary == nil && nature.systemEvent == nil
            && nature.attachmentSummary == nil && nature.bring == nil && !nature.isEncrypted
    }

    /// Les lignes muettes reprennent la facette du message qu'elles NOMMENT, et
    /// d'aucun autre. `nil` quand aucune ligne ne change.
    static func repaired(
        _ rows: [MeeshyConversation],
        with facets: [String: LastMessageFacet]
    ) -> [MeeshyConversation]? {
        var changed = false
        let result = rows.map { row -> MeeshyConversation in
            guard let facet = facets[row.id], facet.id == row.lastMessageId, isMute(row) else { return row }
            var copy = row
            copy.applyLastMessage(facet)
            changed = true
            return copy
        }
        return changed ? result : nil
    }

    /// Relit les lignes muettes du cache de la liste depuis le cache des
    /// messages, sans réseau. Coût nul quand aucune ligne n'est muette.
    static func repair(for engine: ConversationSyncEngine) async {
        let rows = await engine.cache.conversations.load(for: "list").snapshot() ?? []
        var facets: [String: LastMessageFacet] = [:]
        for row in rows where isMute(row) {
            guard let id = row.lastMessageId,
                  let message = await engine.cache.messages.load(for: row.id).snapshot()?
                      .first(where: { $0.id == id && $0.deletedAt == nil && !$0.hasLeftWithItsLifetime(at: Date()) })
            else { continue }
            facets[row.id] = await engine.survivorFacet(message)
        }
        guard !facets.isEmpty else { return }
        let collected = facets
        await engine.cache.conversations.update(for: "list") { conversations in
            repaired(conversations, with: collected) ?? conversations
        }
        engine._conversationsDidChange.send()
    }
}
