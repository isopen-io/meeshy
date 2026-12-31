import Foundation

/// Portée d'un marquage « lu » — l'unité, tout le contexte d'une conversation,
/// tout le contexte d'un post/story, ou l'intégralité de la boîte.
///
/// Une seule portée par geste produit : ouvrir une conversation consomme SES
/// notifications, ouvrir une story consomme LES SIENNES. Le type de
/// notification n'est jamais un discriminant d'entité (`story_new_comment` est
/// émis pour n'importe quel contenu commenté) — c'est le contexte qui décide.
public enum NotificationReadScope: Sendable, Hashable {
    case notification(id: String)
    case conversation(id: String)
    case post(id: String)
    /// Une catégorie entière consommée par un écran dédié — l'écran des
    /// demandes d'ajout consomme `friend_request` / `contact_request` /
    /// `friend_accepted` / `contact_accepted`.
    case types([String])
    case all
}

/// Transformations PURES appliquées à l'instantané cache des notifications.
///
/// Elles existent parce que l'état « lu » ne vivait que dans le tableau
/// `@Published` de la liste : le store GRDB gardait `isRead:false`, et
/// `NotificationListViewModel.loadInitial()` lit le cache AVANT le réseau. Avec
/// une fenêtre fraîche de 2 minutes (`CachePolicy.notifications`), rouvrir la
/// cloche juste après avoir tout lu re-servait l'instantané d'avant le marquage
/// — les notifications lues repartaient non lues.
///
/// Stateless et testables isolément ; l'écriture cache elle-même est faite par
/// `NotificationToastManager`, seul propriétaire du store `notifications`.
public enum NotificationCachePatch {

    /// Applique l'état lu aux lignes couvertes par `scope`, en préservant
    /// l'ordre, le nombre, et l'horodatage de lecture des lignes DÉJÀ lues.
    public static func markingRead(
        _ items: [APINotification],
        scope: NotificationReadScope
    ) -> [APINotification] {
        items.map { item in
            guard !item.isRead, matches(item, scope) else { return item }
            return item.withReadState(true)
        }
    }

    /// Le geste INVERSE de `markingRead`, borné à UNE ligne : le ROLLBACK d'un
    /// marquage optimiste que le serveur a refusé (#7000).
    ///
    /// Borné à un id, et jamais à une portée : un rollback ne rend que ce que
    /// CE geste a pris. Rejouer `.conversation(id:)` à l'envers marquerait non
    /// lues des lignes que d'autres gestes — ou un autre appareil — avaient
    /// légitimement lues.
    public static func markingUnread(_ items: [APINotification], id: String) -> [APINotification] {
        markingUnread(items, ids: [id])
    }

    /// La même chose pour les lignes qu'UN geste a lues ensemble, à l'ouverture
    /// d'un contenu (#26645).
    public static func markingUnread(_ items: [APINotification], ids: Set<String>) -> [APINotification] {
        items.map { item in
            guard item.isRead, ids.contains(item.id) else { return item }
            return item.withReadState(false)
        }
    }

    /// Passe lues les lignes nommées, et elles seules : ce qui est arrivé depuis
    /// que le geste les a relevées reste à dire.
    static func markingRead(_ items: [APINotification], ids: Set<String>) -> [APINotification] {
        items.map { item in
            guard !item.isRead, ids.contains(item.id) else { return item }
            return item.withReadState(true)
        }
    }

    /// Range `row` à son rang `createdAt` (le plus récent d'abord), en
    /// remplaçant la ligne du même id si elle est présente : une notification
    /// RÉÉCRITE après une édition garde sa place au lieu de passer en tête
    /// (#19104). Les dates sont les chaînes ISO 8601 du fil (même format,
    /// donc l'ordre des chaînes est celui des dates).
    ///
    /// Une ligne NOUVELLE plus ancienne que toute la fenêtre n'y entre pas : la
    /// ranger en queue décalerait la pagination par offset (`loadMore` sauterait
    /// une ligne du serveur). Elle reviendra avec la page qui la porte.
    public static func upsertingByCreatedAt(_ items: [APINotification], _ row: APINotification) -> [APINotification] {
        let others = items.filter { $0.id != row.id }
        guard let slot = others.firstIndex(where: { $0.state.createdAt <= row.state.createdAt }) else {
            let wasInTheWindow = others.count != items.count
            return wasInTheWindow || others.isEmpty ? others + [row] : items
        }
        return Array(others[..<slot]) + [row] + Array(others[slot...])
    }

    /// Les lignes NON LUES dont le contexte nomme la demande d'ami
    /// `friendRequestId` passent lues : répondre à une demande (accepter,
    /// refuser) consomme sa notification — prédicat `read-bulk` de portée
    /// `context`, clé `friendRequestId` (#19104).
    public static func markingRead(_ items: [APINotification], friendRequestId: String) -> [APINotification] {
        items.map { item in
            guard !item.isRead, item.context?.friendRequestId == friendRequestId else { return item }
            return item.withReadState(true)
        }
    }

    /// Retire une ligne (suppression utilisateur ou événement `notification:deleted`).
    public static func removing(_ items: [APINotification], id: String) -> [APINotification] {
        items.filter { $0.id != id }
    }

    /// Les lignes qu'un marquage de `scope` ferait basculer.
    static func unreadIds(_ items: [APINotification], scope: NotificationReadScope) -> [String] {
        items.filter { !$0.isRead && matches($0, scope) }.map(\.id)
    }

    /// Les lignes non lues que la passerelle compte encore à `now` : elle écarte une notification périmée de sa liste et de
    /// son compteur (`visibleNotificationsWhere`), sans l'annoncer.
    static func countedUnread(_ items: [APINotification], at now: Date) -> Int {
        items.filter { item in
            guard !item.isRead else { return false }
            return item.state.expiresAt.flatMap(WireDate.date(from:)).map { $0 > now } ?? true
        }.count
    }

    private static func matches(_ item: APINotification, _ scope: NotificationReadScope) -> Bool {
        switch scope {
        case .all:
            return true
        case .notification(let id):
            return item.id == id
        case .conversation(let id):
            return item.context?.conversationId == id
        case .post(let id):
            return item.context?.postId == id
        case .types(let types):
            return types.contains(item.type)
        }
    }
}
