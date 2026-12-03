import Foundation
import MeeshySDK

/// Ce que la vue Amis montre, section par section (#21317) : « À répondre », « Suggestions », « En attente ».
/// Une section vide ne se dessine pas.
///
/// La règle est pure : elle croise les listes chargées avec l'état VIVANT des relations (`FriendshipCache`),
/// que les événements `friend-request:*` tiennent à jour. Une demande retirée, refusée ou acceptée ailleurs
/// quitte donc sa section sans relecture réseau.
nonisolated struct FriendsSections: Equatable {
    let toAnswer: [FriendRequest]
    let suggestions: [FriendSuggestion]
    let pending: [FriendRequest]

    var isEmpty: Bool { toAnswer.isEmpty && suggestions.isEmpty && pending.isEmpty }

    /// - Parameters:
    ///   - isHydrated: tant que l'état des relations n'est pas connu, les listes chargées font foi.
    ///   - status: l'état vivant de la relation avec une personne.
    static func resolve(
        received: [FriendRequest],
        sent: [FriendRequest],
        suggestions: [FriendSuggestion],
        isHydrated: Bool,
        status: (String) -> FriendshipStatus
    ) -> FriendsSections {
        let toAnswer = received.filter { request in
            guard isHydrated else { return true }
            if case .pendingReceived = status(request.senderId) { return true }
            return false
        }
        let pending = sent.filter { request in
            guard isHydrated else { return true }
            if case .pendingSent = status(request.receiverId) { return true }
            return false
        }
        let alreadyListed = Set(toAnswer.map(\.senderId) + pending.map(\.receiverId))
        let proposed = suggestions.filter { suggestion in
            !alreadyListed.contains(suggestion.id) && status(suggestion.id) != .friend
        }
        return FriendsSections(toAnswer: toAnswer, suggestions: proposed, pending: pending)
    }

    /// Une demande vient d'arriver (le compte vivant dépasse ce qui est affiché) : la liste se relit.
    static func shouldReloadReceived(livePendingCount: Int, shownCount: Int) -> Bool {
        livePendingCount > shownCount
    }
}

/// Ce que la barre d'outils de la vue Amis ouvre en feuille.
nonisolated enum FriendsPanel: String, Identifiable {
    case contacts
    case blocked

    var id: String { rawValue }

    /// La section que désigne un ancien lien vers la découverte : seul « Bloqués » ouvre une feuille,
    /// « Demandes » et « Découvrir » mènent au haut de la liste (« À répondre » y est la première section).
    init?(initialTab: DiscoveryTab) {
        switch initialTab {
        case .blocked: self = .blocked
        case .discover, .requests: return nil
        }
    }
}
