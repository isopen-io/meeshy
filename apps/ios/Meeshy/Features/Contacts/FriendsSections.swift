import Foundation
import MeeshySDK
import MeeshyUI

/// Ce que la vue Amis montre, section par section : « À répondre » (#21317), « Amis », « Suggestions ».
/// Une section vide ne se dessine pas.
///
/// « Amis » porte mes amis, puis, sous le sous-titre « En attente », les demandes que j'ai envoyées : elles
/// ne sont plus une section ni une puce. Le compte de la section, et donc de sa puce, est celui des amis
/// seuls ; « En attente » porte le sien.
///
/// La règle est pure : elle croise les listes chargées avec l'état VIVANT des relations (`FriendshipCache`),
/// que les événements `friend-request:*` tiennent à jour. Une demande retirée, refusée ou acceptée ailleurs
/// quitte donc sa section sans relecture réseau.
///
/// Les demandes se rangent par `PeopleOrder.requests` : l'ordre ne dépend pas de celui des pages.
nonisolated struct FriendsSections: Equatable {
    let toAnswer: [FriendRequest]
    let friends: [FriendRequestUser]
    /// Les demandes envoyées, sous « En attente » dans la section Amis.
    let pending: [FriendRequest]
    let suggestions: [FriendSuggestion]

    var isEmpty: Bool { FriendsSection.allCases.allSatisfy { isEmpty(of: $0) } }

    /// Les sections non vides, dans l'ordre de la liste : ce sont les puces du rail.
    var filled: [FriendsSection] {
        FriendsSection.allCases.filter { !isEmpty(of: $0) }
    }

    func isEmpty(of section: FriendsSection) -> Bool {
        switch section {
        case .toAnswer: return toAnswer.isEmpty
        case .friends: return friends.isEmpty && pending.isEmpty
        case .suggestions: return suggestions.isEmpty
        }
    }

    /// Le compte du titre de section, et donc de sa puce. « Amis » compte les amis seuls (« En attente »
    /// porte le sien) ; « Suggestions » n'en a pas.
    func count(of section: FriendsSection) -> Int? {
        switch section {
        case .toAnswer: return toAnswer.count
        case .friends: return friends.isEmpty ? nil : friends.count
        case .suggestions: return nil
        }
    }

    /// - Parameters:
    ///   - isHydrated: tant que l'état des relations n'est pas connu, les listes chargées font foi.
    ///   - status: l'état vivant de la relation avec une personne.
    ///   - pendingReceived: la demande reçue d'une personne qui attend ma réponse, telle que l'état vivant la tient
    ///     (`FriendshipCache.pendingReceivedRequestId`) : une montée de cercle venant d'un ami y est, alors que son
    ///     état dit `.friend`.
    static func resolve(
        received: [FriendRequest],
        friends: [FriendRequestUser] = [],
        sent: [FriendRequest],
        suggestions: [FriendSuggestion],
        isHydrated: Bool,
        status: (String) -> FriendshipStatus,
        pendingReceived: (String) -> String? = { _ in nil }
    ) -> FriendsSections {
        let toAnswer = PeopleOrder.requests(received).filter { request in
            guard isHydrated else { return true }
            if case .pendingReceived = status(request.senderId) { return true }
            // D1 (#22468) : le chiffre du bouton Amis compte la montée de cercle d'un ami ; « À répondre » la montre.
            return pendingReceived(request.senderId) == request.id
        }
        let pending = PeopleOrder.requests(sent).filter { request in
            guard isHydrated else { return true }
            if case .pendingSent = status(request.receiverId) { return true }
            return false
        }
        let alreadyListed = Set(toAnswer.map(\.senderId) + pending.map(\.receiverId) + friends.map(\.id))
        let proposed = suggestions.filter { suggestion in
            !alreadyListed.contains(suggestion.id) && status(suggestion.id) != .friend
        }
        return FriendsSections(toAnswer: toAnswer, friends: friends, pending: pending, suggestions: proposed)
    }

    /// Les sections réduites à ce qui répond à la recherche (vue Amis v3, M2) : chacune ne garde que les personnes
    /// trouvées sur leur nom, leur @pseudo ou le nom personnel que je leur donne, dans l'ordre où elles étaient.
    /// Sous deux caractères utiles, rien ne répond.
    func matching(_ query: String, locale: Locale = .current) -> FriendsSections {
        guard PeopleSearch.needle(query, locale: locale) != nil else {
            return FriendsSections(toAnswer: [], friends: [], pending: [], suggestions: [])
        }
        let answers: (FriendRequestUser?) -> Bool = { person in
            person.map { PeopleSearch.matches($0, query: query, locale: locale) } ?? false
        }
        return FriendsSections(
            toAnswer: toAnswer.filter { answers($0.sender) },
            friends: friends.filter { answers($0) },
            pending: pending.filter { answers($0.receiver) },
            suggestions: suggestions.filter {
                PeopleSearch.matches(query: query, name: $0.name, username: $0.username, contactName: nil, locale: locale)
            }
        )
    }

    /// Les personnes que les sections montrent : la recherche de comptes ne les redit pas.
    var personIds: Set<String> {
        Set(toAnswer.map(\.senderId) + friends.map(\.id) + pending.map(\.receiverId) + suggestions.map(\.id))
    }

    /// La puce que la vue Amis pose à son ouverture, une seule fois : « Amis » dès que sa section est
    /// remplie et que le rail se pose ; « Tout » quand tout est chargé sans qu'elle le soit.
    /// - Returns: `nil` tant qu'il faut attendre (chargement en cours, ou recherche active).
    static func openingSelection(
        filled: [FriendsSection],
        isSearching: Bool,
        isLoaded: Bool
    ) -> MeeshySectionRailItem<FriendsSection>? {
        guard !isSearching else { return nil }
        let friends = MeeshySectionRailItem<FriendsSection>.section(.friends)
        if MeeshySectionRail(filled: filled, requested: friends).selection == friends { return friends }
        return isLoaded ? .all : nil
    }

    /// Les amis se rangent sous leurs en-têtes (C3 : les lettres ; v3, L4 : les cercles) quand la section Amis est
    /// seule à l'écran — sa puce est active, ou c'est la seule section —, hors recherche. Sous « Tout », le tri range
    /// sans en-tête.
    static func alphabetizesFriends(visible: [FriendsSection], isSearching: Bool) -> Bool {
        !isSearching && visible == [.friends]
    }

    /// Une demande vient d'arriver (le compte vivant dépasse ce qui est affiché) : la liste se relit.
    static func shouldReloadReceived(livePendingCount: Int, shownCount: Int) -> Bool {
        livePendingCount > shownCount
    }

    /// Le sous-titre des demandes envoyées, dans la section Amis.
    static var pendingTitle: String {
        String(localized: "friends.section.pending", defaultValue: "En attente", bundle: .main)
    }
}

/// Une section de la vue Amis, dans l'ordre de la liste. « Jouer » et « Du nouveau » de la planche
/// n'existent pas encore sur iOS : ni section, ni puce. Les demandes envoyées vivent dans « Amis ».
nonisolated enum FriendsSection: String, CaseIterable, Sendable {
    case toAnswer = "to-answer"
    case friends
    case suggestions

    /// Le titre de la section, et le libellé de sa puce.
    var title: String {
        switch self {
        case .toAnswer:
            return String(localized: "friends.section.to-answer", defaultValue: "À répondre", bundle: .main)
        case .friends:
            return String(localized: "friends.section.friends", defaultValue: "Amis", bundle: .main)
        case .suggestions:
            return String(localized: "friends.section.suggestions", defaultValue: "Suggestions", bundle: .main)
        }
    }
}

/// Ce que la vue Amis ouvre en feuille : le carnet (bouton Carnet de l'en-tête) ou les personnes bloquées (menu).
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
