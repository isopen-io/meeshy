import Foundation
import MeeshySDK

// MARK: - Les filtres de la section Amis, et la recherche (vue Amis v3, M1–M2, #22739)
//
// Quand la section Amis est seule à l'écran, une seconde rangée de puces la filtre par cercle et par présence :
// Tous · Sang n · Proches n · Amis n · Connaissances n · En ligne n. Une puce vide ne paraît pas ; le filtre et le tri
// se combinent (le filtre retient, le tri range). La recherche répond sur le nom, le @pseudo et le nom personnel
// (`contactName`), dans toutes les sections. Tout se décide ici, sans vue.

/// Un filtre de la section Amis.
nonisolated enum FriendsFilter: Hashable, Sendable {
    case all
    case circle(RelationLevel)
    case online

    /// La clé stable de la puce : son identifiant d'accessibilité.
    var key: String {
        switch self {
        case .all: return "all"
        case .circle(let level): return level.rawValue.lowercased()
        case .online: return "online"
        }
    }
}

/// Une puce de filtre : son filtre, et le compte des amis qu'il retient (`nil` pour « Tous »).
nonisolated struct FriendsFilterChip: Equatable, Sendable {
    let filter: FriendsFilter
    let count: Int?
}

nonisolated enum FriendsFilters {
    /// Les puces de la rangée : « Tous », puis chaque cercle qui compte des amis, du plus proche au moins proche, puis
    /// « En ligne ». Sans aucune puce à côté de « Tous », la rangée ne se pose pas.
    static func chips<Friend>(
        _ friends: [Friend],
        circle: (Friend) -> RelationLevel?,
        online: (Friend) -> Bool
    ) -> [FriendsFilterChip] {
        let levels = friends.map(circle)
        let circles = FriendsOrder.circles.compactMap { level -> FriendsFilterChip? in
            let count = levels.filter { $0 == level }.count
            return count > 0 ? FriendsFilterChip(filter: .circle(level), count: count) : nil
        }
        let connected = friends.filter(online).count
        let presence = connected > 0 ? [FriendsFilterChip(filter: .online, count: connected)] : []
        let narrowing = circles + presence
        return narrowing.isEmpty ? [] : [FriendsFilterChip(filter: .all, count: nil)] + narrowing
    }

    /// Le filtre en vigueur : celui demandé si sa puce paraît encore, sinon « Tous ».
    static func resolve(_ requested: FriendsFilter, among chips: [FriendsFilterChip]) -> FriendsFilter {
        chips.contains { $0.filter == requested } ? requested : .all
    }

    /// Les amis que le filtre retient, dans l'ordre remis.
    static func apply<Friend>(
        _ filter: FriendsFilter,
        to friends: [Friend],
        circle: (Friend) -> RelationLevel?,
        online: (Friend) -> Bool
    ) -> [Friend] {
        switch filter {
        case .all: return friends
        case .circle(let level): return friends.filter { circle($0) == level }
        case .online: return friends.filter(online)
        }
    }

    /// La rangée de filtres se pose quand la section Amis est seule à l'écran, hors recherche : la condition même de
    /// ses en-têtes (`FriendsSections.alphabetizesFriends`).
    static func showsRow(visible: [FriendsSection], isSearching: Bool) -> Bool {
        FriendsSections.alphabetizesFriends(visible: visible, isSearching: isSearching)
    }
}

// MARK: - La recherche d'une personne (M2)

nonisolated enum PeopleSearch {
    /// Sous ce nombre de caractères, la recherche n'est pas active.
    static let minimumQueryLength = 2

    private static let folding: String.CompareOptions = [.caseInsensitive, .diacriticInsensitive, .widthInsensitive]

    /// La requête prête à comparer : sans blancs autour ni « @ » de tête, accents et casse repliés ; `nil` sous deux
    /// caractères.
    static func needle(_ query: String, locale: Locale = .current) -> String? {
        var trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasPrefix("@") { trimmed.removeFirst() }
        guard trimmed.count >= minimumQueryLength else { return nil }
        return trimmed.folding(options: folding, locale: locale)
    }

    /// La personne répond-elle à la recherche ? Sur son nom, son @pseudo ou le nom personnel que je lui ai donné.
    static func matches(
        query: String,
        name: String,
        username: String?,
        contactName: String?,
        locale: Locale = .current
    ) -> Bool {
        guard let needle = needle(query, locale: locale) else { return true }
        return [name, username, contactName].contains { field in
            field?.folding(options: folding, locale: locale).contains(needle) ?? false
        }
    }

    static func matches(_ person: FriendRequestUser, query: String, locale: Locale = .current) -> Bool {
        matches(query: query, name: person.name, username: person.username, contactName: person.contactName, locale: locale)
    }
}
