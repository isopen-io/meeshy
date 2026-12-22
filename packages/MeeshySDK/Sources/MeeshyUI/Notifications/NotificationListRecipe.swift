import Foundation

/// La sortie d'une cloche vide : revenir à « Toutes » depuis un filtre, ou
/// actualiser quand « Toutes » est déjà vide.
public nonisolated enum NotificationEmptyExit: Sendable, Equatable {
    case showAll
    case refresh
}

/// **La cloche suit le kit (#25399).** Ce que la vue montre se décide ici :
/// le compte des non lues se lit SUR la puce « Non lues » (une seule place à
/// l'écran), et un vide plein écran a toujours une sortie.
public enum NotificationListRecipe {

    /// Le compte que porte une puce : la puce « Non lues » seule, et seulement
    /// quand il reste une non lue.
    public static func chipCount(for category: NotificationCategory, unreadCount: Int) -> Int? {
        guard category == .unread, unreadCount > 0 else { return nil }
        return unreadCount
    }

    /// La sortie du vide de `category`.
    public static func emptyExit(for category: NotificationCategory) -> NotificationEmptyExit {
        category == .all ? .refresh : .showAll
    }
}
