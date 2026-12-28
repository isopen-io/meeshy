import Foundation

/// Faut-il demander au serveur de marquer lue une portée (#26645) ?
///
/// Ne se tait que ce qu'on SAIT inutile : le cache de la cloche est peuplé, aucune ligne non lue n'y porte cette
/// portée, et `serverUnread` (le compteur que le serveur a servi) ne dit pas que des non-lues vivent au-delà du cache,
/// qui ne tient que la première page. Dans le doute, la requête part : le serveur fait autorité.
enum NotificationReadNeed {

    static func mustAsk(_ held: [APINotification], scope: NotificationReadScope, serverUnread: Int? = nil) -> Bool {
        guard !held.isEmpty else { return true }
        guard NotificationCachePatch.markingRead(held, scope: scope) == held else { return true }
        return held.count(where: { !$0.isRead }) < (serverUnread ?? 0)
    }
}
