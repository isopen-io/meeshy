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

    /// Les sections non vides, dans l'ordre de la liste : ce sont les puces du rail.
    var filled: [FriendsSection] {
        FriendsSection.allCases.filter { !isEmpty(of: $0) }
    }

    func isEmpty(of section: FriendsSection) -> Bool {
        switch section {
        case .toAnswer: return toAnswer.isEmpty
        case .suggestions: return suggestions.isEmpty
        case .pending: return pending.isEmpty
        }
    }

    /// Le compte du titre de section, et donc de sa puce. « Suggestions » n'en a pas.
    func count(of section: FriendsSection) -> Int? {
        switch section {
        case .toAnswer: return toAnswer.count
        case .suggestions: return nil
        case .pending: return pending.count
        }
    }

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

/// Une section de la vue Amis, dans l'ordre de la liste. « Jouer » et « Du nouveau » de la planche
/// n'existent pas encore sur iOS : ni section, ni puce.
nonisolated enum FriendsSection: String, CaseIterable, Sendable {
    case toAnswer = "to-answer"
    case suggestions
    case pending

    /// Le titre de la section, et le libellé de sa puce.
    var title: String {
        switch self {
        case .toAnswer:
            return String(localized: "friends.section.to-answer", defaultValue: "À répondre", bundle: .main)
        case .suggestions:
            return String(localized: "friends.section.suggestions", defaultValue: "Suggestions", bundle: .main)
        case .pending:
            return String(localized: "friends.section.pending", defaultValue: "En attente", bundle: .main)
        }
    }
}

/// Ce que la vue Amis ouvre en feuille : le carnet (tuile « Carnet ») ou les personnes bloquées (menu).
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
