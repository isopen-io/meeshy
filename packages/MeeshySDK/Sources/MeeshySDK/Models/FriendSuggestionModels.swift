import Foundation

// MARK: - Raison d'une suggestion

/// Ce qui relie le lecteur à la personne proposée (#21314). L'ordre des cas EST l'ordre de force,
/// le même que `FRIEND_SUGGESTION_REASON_KINDS` (`packages/shared/types/friend-suggestions.ts`).
public enum FriendSuggestionReason: Codable, Sendable, Hashable {
    case inYourContacts
    case hasYouInContacts
    case mutualFriends(count: Int)
    case inAFriendsContacts(count: Int)
    case sharedCommunity(count: Int, communityName: String?)
    case sharedLanguage(languages: [String])

    /// Le rang de force : 0 est la raison la plus forte.
    public var strength: Int {
        switch self {
        case .inYourContacts: return 0
        case .hasYouInContacts: return 1
        case .mutualFriends: return 2
        case .inAFriendsContacts: return 3
        case .sharedCommunity: return 4
        case .sharedLanguage: return 5
        }
    }

    /// La valeur de `kind` sur le fil.
    public var kind: String {
        switch self {
        case .inYourContacts: return "in-your-contacts"
        case .hasYouInContacts: return "has-you-in-contacts"
        case .mutualFriends: return "mutual-friends"
        case .inAFriendsContacts: return "in-a-friends-contacts"
        case .sharedCommunity: return "shared-community"
        case .sharedLanguage: return "shared-language"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case kind, count, communityName, languages
    }

    /// Une `kind` inconnue lève `FriendSuggestionReasonUnknownKind` : `FriendSuggestion` l'écarte
    /// au lieu d'échouer, pour qu'un serveur plus récent ne vide pas la liste d'un ancien client.
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let kind = try container.decode(String.self, forKey: .kind)
        switch kind {
        case "in-your-contacts":
            self = .inYourContacts
        case "has-you-in-contacts":
            self = .hasYouInContacts
        case "mutual-friends":
            self = .mutualFriends(count: try container.decode(Int.self, forKey: .count))
        case "in-a-friends-contacts":
            self = .inAFriendsContacts(count: try container.decode(Int.self, forKey: .count))
        case "shared-community":
            self = .sharedCommunity(
                count: try container.decode(Int.self, forKey: .count),
                communityName: try container.decodeIfPresent(String.self, forKey: .communityName)
            )
        case "shared-language":
            self = .sharedLanguage(languages: try container.decode([String].self, forKey: .languages))
        default:
            throw FriendSuggestionReasonUnknownKind(kind: kind)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(kind, forKey: .kind)
        switch self {
        case .inYourContacts, .hasYouInContacts:
            break
        case .mutualFriends(let count), .inAFriendsContacts(let count):
            try container.encode(count, forKey: .count)
        case .sharedCommunity(let count, let communityName):
            try container.encode(count, forKey: .count)
            try container.encode(communityName, forKey: .communityName)
        case .sharedLanguage(let languages):
            try container.encode(languages, forKey: .languages)
        }
    }
}

public struct FriendSuggestionReasonUnknownKind: Error, Sendable, Equatable {
    public let kind: String
}

/// Une raison lue sans faire échouer la liste : illisible ou inconnue ⇒ `nil`.
private struct LenientFriendSuggestionReason: Decodable {
    let reason: FriendSuggestionReason?

    init(from decoder: Decoder) throws {
        reason = try? FriendSuggestionReason(from: decoder)
    }
}

// MARK: - Suggestion

/// Une personne proposée aujourd'hui. Aucune présence ne voyage avec elle (#21314).
public struct FriendSuggestion: Codable, CacheIdentifiable, Identifiable, Sendable, Hashable {
    public let id: String
    public let username: String
    public let displayName: String
    public let avatarUrl: String?
    /// Les raisons LISIBLES par ce client, dans l'ordre servi.
    public let reasons: [FriendSuggestionReason]

    public init(
        id: String,
        username: String,
        displayName: String,
        avatarUrl: String? = nil,
        reasons: [FriendSuggestionReason] = []
    ) {
        self.id = id
        self.username = username
        self.displayName = displayName
        self.avatarUrl = avatarUrl
        self.reasons = reasons
    }

    private enum CodingKeys: String, CodingKey {
        case id, username, displayName, avatarUrl, reasons
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        username = try container.decode(String.self, forKey: .username)
        displayName = try container.decodeIfPresent(String.self, forKey: .displayName) ?? username
        avatarUrl = try container.decodeIfPresent(String.self, forKey: .avatarUrl)
        let lenient = try container.decodeIfPresent([LenientFriendSuggestionReason].self, forKey: .reasons) ?? []
        reasons = lenient.compactMap(\.reason)
    }

    /// Le nom à afficher : le nom public, ou l'identifiant quand il est vide.
    public var name: String {
        displayName.isEmpty ? username : displayName
    }

    /// La raison à AFFICHER quand il n'y a de place que pour une : la plus forte.
    public var primaryReason: FriendSuggestionReason? {
        reasons.min { $0.strength < $1.strength }
    }
}

// MARK: - Réponse

/// `GET /api/v1/directory/suggestions` — la sélection du jour, stable jusqu'à `refreshesAt`.
public struct FriendSuggestionsResponse: Decodable, Sendable, Equatable {
    /// Le jour UTC de la sélection, `AAAA-MM-JJ`.
    public let day: String
    public let dailyLimit: Int
    /// L'instant ISO 8601 où la sélection change, tel que servi.
    public let refreshesAt: String
    public let suggestions: [FriendSuggestion]

    public init(day: String, dailyLimit: Int, refreshesAt: String, suggestions: [FriendSuggestion]) {
        self.day = day
        self.dailyLimit = dailyLimit
        self.refreshesAt = refreshesAt
        self.suggestions = suggestions
    }
}
