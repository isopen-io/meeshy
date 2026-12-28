import Foundation

/// La place que chaque ligne de la liste avait avant mon envoi, tant que le serveur ne l'a pas accusé (#26658).
///
/// Un envoi monte sa ligne à l'heure de l'APPAREIL. Retiré sans qu'aucun message précédent soit en cache, il laisse une
/// ligne vide : elle doit rendre aussi cette heure, qui n'est celle d'aucun message. Rien ne la corrigerait ensuite, le
/// serveur n'ayant jamais eu cet envoi ; et sur un appareil en avance, elle ferait refuser les vrais messages suivants
/// (`admitsLastMessage`). Android n'a rien à rendre : son rang ne suit que l'heure servie.
struct RowRankBeforeSend: Sendable {
    private struct Entry: Sendable {
        let sentId: String
        let at: Date
    }

    private var entries: [String: Entry] = [:]

    /// - Parameters:
    ///   - row: la ligne telle qu'elle est AVANT l'envoi. Deux envois de suite gardent la place d'avant le premier.
    ///   - aliases: non vide quand c'est l'accusé de l'un d'eux : l'envoi existe, sa place est la bonne.
    mutating func noteSend(_ sentId: String?, replacing aliases: [String], over row: MeeshyConversation) {
        let pending = entries[row.id]
        guard aliases.isEmpty else {
            if let pending, aliases.contains(pending.sentId) { entries[row.id] = nil }
            return
        }
        guard let sentId, sentId != row.lastMessageId else { return }
        let beforeThePendingOne = pending?.sentId == row.lastMessageId ? pending?.at : nil
        entries[row.id] = Entry(sentId: sentId, at: beforeThePendingOne ?? row.lastMessageAt)
    }

    /// La place à rendre quand `sentId` est retiré ; `nil` pour tout message qui n'est pas un envoi en attente.
    mutating func take(beforeSending sentId: String, in conversationId: String) -> Date? {
        guard let entry = entries[conversationId], entry.sentId == sentId else { return nil }
        entries[conversationId] = nil
        return entry.at
    }
}
