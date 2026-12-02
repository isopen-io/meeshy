import Foundation
import MeeshySDK

/// Ce qu'on lit sous le nom d'une personne proposée (#21315) : sa raison la plus forte, en une ligne.
nonisolated enum FriendSuggestionReasonLabel {

    /// La raison principale de la suggestion, ou `nil` quand ce client n'en lit aucune.
    static func text(for suggestion: FriendSuggestion, locale: Locale = .current) -> String? {
        suggestion.primaryReason.map { text(for: $0, locale: locale) }
    }

    static func text(for reason: FriendSuggestionReason, locale: Locale = .current) -> String {
        switch reason {
        case .inYourContacts:
            return String(localized: "friends.suggestion.reason.in-your-contacts", defaultValue: "Dans tes contacts", bundle: .main)
        case .hasYouInContacts:
            return String(localized: "friends.suggestion.reason.has-you-in-contacts", defaultValue: "T'a dans ses contacts", bundle: .main)
        case .mutualFriends(let count):
            return String(localized: "friends.suggestion.reason.mutual-friends", defaultValue: "\(count) amis en commun", bundle: .main)
        case .inAFriendsContacts(let count):
            return String(localized: "friends.suggestion.reason.in-a-friends-contacts", defaultValue: "Dans les contacts de \(count) amis", bundle: .main)
        case .closeCircleChain:
            return String(localized: "friends.suggestion.reason.close-circle-chain", defaultValue: "Proche de tes proches", bundle: .main)
        case .sharedCommunity(let count, let communityName):
            return sharedCommunity(count: count, name: communityName)
        case .sharedLanguage(let languages):
            return sharedLanguage(languages, locale: locale)
        }
    }

    private static func sharedCommunity(count: Int, name: String?) -> String {
        guard let name, !name.isEmpty else {
            return String(localized: "friends.suggestion.reason.shared-community.count", defaultValue: "\(count) communautés en commun", bundle: .main)
        }
        return String(localized: "friends.suggestion.reason.shared-community.named", defaultValue: "Aussi dans \(name)", bundle: .main)
    }

    private static func sharedLanguage(_ languages: [String], locale: Locale) -> String {
        let names = languages.compactMap { locale.localizedString(forLanguageCode: $0) }
        guard !names.isEmpty else {
            return String(localized: "friends.suggestion.reason.shared-language.generic", defaultValue: "Parle la même langue", bundle: .main)
        }
        let list = ListFormatter.localizedString(byJoining: names)
        return String(localized: "friends.suggestion.reason.shared-language", defaultValue: "Parle aussi \(list)", bundle: .main)
    }
}
