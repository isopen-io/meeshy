import Foundation

/// L'état que montre le détail d'une communauté (#18290 M1), l'identité que suit son fondu.
/// Cache d'abord : une communauté lue reste affichée pendant une relecture, même ratée.
/// Rien de lu et aucun échec ⇒ le sablier, jamais un écran vide avant la première lecture.
nonisolated enum CommunityDetailPhase: Equatable, Sendable {
    case loading
    case loaded
    case failed

    nonisolated static func of(isLoading: Bool, hasCommunity: Bool, hasFailure: Bool) -> CommunityDetailPhase {
        if hasCommunity { return .loaded }
        return hasFailure && !isLoading ? .failed : .loading
    }
}

/// L'état que montre la feuille « Ajouter une conversation » (#18290), même règle :
/// une liste déjà lue reste en place pendant qu'on lit la suite.
nonisolated enum CommunityAddChannelPhase: Equatable, Sendable {
    case loading
    case empty
    case list

    nonisolated static func of(isLoading: Bool, hasConversations: Bool, hasShown: Bool) -> CommunityAddChannelPhase {
        if isLoading && !hasConversations { return .loading }
        return !hasShown && !isLoading ? .empty : .list
    }
}
