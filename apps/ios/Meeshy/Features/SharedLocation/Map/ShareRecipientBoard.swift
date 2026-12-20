import Foundation
import MeeshySDK
import MeeshyUI

nonisolated enum ShareRecipientSection: String, Hashable, Sendable, CaseIterable {
    case recents
    case blood
    case close
    case friend
    case acquaintance

    var key: String { rawValue }

    var level: RelationLevel? {
        switch self {
        case .recents: return nil
        case .blood: return .blood
        case .close: return .close
        case .friend: return .friend
        case .acquaintance: return .acquaintance
        }
    }
}

nonisolated struct ShareRecipientBoard: Equatable {
    let rail: MeeshySectionRail<ShareRecipientSection>
    let people: [ShareMyLocationRecipient]
    let isSearching: Bool
    private let counts: [ShareRecipientSection: Int]

    init(
        recipients: [ShareMyLocationRecipient],
        recents: [String],
        requested: MeeshySectionRailItem<ShareRecipientSection>,
        query: String,
        found: [ShareMyLocationRecipient] = []
    ) {
        let offered = Self.unique(recipients)
        let needle = Self.folded(query)
        let searching = !needle.isEmpty
        let bySection = Dictionary(uniqueKeysWithValues: ShareRecipientSection.allCases.map { section in
            (section, Self.people(in: section, among: offered, recents: recents))
        })
        let filled = ShareRecipientSection.allCases.filter { !(bySection[$0] ?? []).isEmpty }
        let settled = MeeshySectionRail(filled: filled, requested: requested, isSearching: searching)
        rail = settled
        isSearching = searching
        counts = bySection.mapValues(\.count)
        let listed = Self.listed(offered, bySection: bySection, rail: settled, needle: needle)
        let mine = Set(offered.map(\.userId))
        people = searching ? listed + Self.unique(found).filter { !mine.contains($0.userId) } : listed
    }

    func count(of section: ShareRecipientSection) -> Int {
        counts[section] ?? 0
    }

    static func matches(_ recipient: ShareMyLocationRecipient, query: String) -> Bool {
        let needle = folded(query)
        guard !needle.isEmpty else { return true }
        return matches(recipient, needle: needle)
    }

    static func ordered(_ recipients: [ShareMyLocationRecipient]) -> [ShareMyLocationRecipient] {
        recipients.sorted { lhs, rhs in
            let left = rank(lhs.circle)
            let right = rank(rhs.circle)
            guard left == right else { return left > right }
            return precedesByName(lhs, rhs)
        }
    }

    private static func listed(
        _ offered: [ShareMyLocationRecipient],
        bySection: [ShareRecipientSection: [ShareMyLocationRecipient]],
        rail: MeeshySectionRail<ShareRecipientSection>,
        needle: String
    ) -> [ShareMyLocationRecipient] {
        guard needle.isEmpty else { return ordered(offered).filter { matches($0, needle: needle) } }
        guard let section = rail.selection.section else { return ordered(offered) }
        return bySection[section] ?? []
    }

    private static func people(
        in section: ShareRecipientSection,
        among offered: [ShareMyLocationRecipient],
        recents: [String]
    ) -> [ShareMyLocationRecipient] {
        guard let level = section.level else {
            let known = Dictionary(offered.map { ($0.userId, $0) }, uniquingKeysWith: { first, _ in first })
            return uniqueIds(recents).compactMap { known[$0] }
        }
        return offered.filter { $0.circle == level }.sorted(by: precedesByName)
    }

    private static func matches(_ recipient: ShareMyLocationRecipient, needle: String) -> Bool {
        if folded(recipient.name).contains(needle) { return true }
        guard let username = recipient.username else { return false }
        return folded(username).contains(needle)
    }

    private static func folded(_ text: String) -> String {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let bare = trimmed.hasPrefix("@") ? String(trimmed.dropFirst()) : trimmed
        return bare.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
    }

    private static func precedesByName(_ lhs: ShareMyLocationRecipient, _ rhs: ShareMyLocationRecipient) -> Bool {
        let left = folded(lhs.name)
        let right = folded(rhs.name)
        return left == right ? lhs.userId < rhs.userId : left < right
    }

    private static func rank(_ circle: RelationLevel?) -> Int {
        switch circle {
        case .blood: return 5
        case .close: return 4
        case .friend: return 3
        case .acquaintance: return 2
        case .community: return 1
        case .public: return 0
        case nil: return -1
        }
    }

    private static func unique(_ recipients: [ShareMyLocationRecipient]) -> [ShareMyLocationRecipient] {
        var seen = Set<String>()
        return recipients.filter { seen.insert($0.userId).inserted }
    }

    private static func uniqueIds(_ ids: [String]) -> [String] {
        var seen = Set<String>()
        return ids.filter { seen.insert($0).inserted }
    }
}

nonisolated enum ShareRecipientDetails {
    static func line(username: String?, circleTitle: String?) -> String? {
        let handle = username
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .flatMap { $0.isEmpty ? nil : ($0.hasPrefix("@") ? $0 : "@" + $0) }
        let parts = [handle, circleTitle].compactMap { $0 }.filter { !$0.isEmpty }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    static func accentHex(of recipient: ShareMyLocationRecipient) -> String {
        DynamicColorGenerator.profileAccentHex(userId: recipient.userId, name: recipient.name)
    }
}

nonisolated enum ShareRecentRecipients {
    static let limit = 8

    static func recorded(_ existing: [String], sent: [String]) -> [String] {
        var seen = Set<String>()
        let merged = (sent + existing).filter { !$0.isEmpty && seen.insert($0).inserted }
        return Array(merged.prefix(limit))
    }
}

/// **Par où ma position atteint une personne** (#25032). La loi d'accès n'ouvre la CARTE qu'à partir d'Ami
/// (`location.temporary`) : une personne trouvée sur la plateforme hors de mes cercles la reçoit dans NOTRE CONVERSATION,
/// par la carte en direct — jamais un partage que la passerelle tairait.
nonisolated enum ShareMyLocationReach: String, Equatable, Sendable {
    case map
    case conversation
}

/// Les personnes choisies, rangées par le chemin qui les atteint, dans l'ordre du geste.
nonisolated enum ShareMyLocationTargets {
    static func split(_ chosen: [ShareMyLocationRecipient]) -> (map: [String], conversation: [String]) {
        (chosen.filter { $0.reach == .map }.map(\.userId), chosen.filter { $0.reach == .conversation }.map(\.userId))
    }
}

/// La recherche dans l'annuaire de la plateforme, sous celle de mes cercles : à partir de deux caractères.
nonisolated enum ShareMyLocationPlatformSearch {
    static let minimumLength = 2
    static let limit = 20
    /// La frappe se pose avant d'interroger l'annuaire.
    static let settle: Duration = .milliseconds(300)

    static func searches(_ query: String) -> Bool {
        query.trimmingCharacters(in: .whitespacesAndNewlines).count >= minimumLength
    }
}

extension ShareMyLocationRecipient {
    /// Une personne de la plateforme : nommée par son nom affiché, sinon son pseudo ; jamais moi.
    nonisolated static func platform(_ user: UserSearchResult, me: String) -> ShareMyLocationRecipient? {
        guard user.id.lowercased() != me.lowercased() else { return nil }
        let shown = user.displayName?.trimmingCharacters(in: .whitespacesAndNewlines)
        return ShareMyLocationRecipient(userId: user.id, name: shown.flatMap { $0.isEmpty ? nil : $0 } ?? user.username,
                                        circle: nil, avatarURL: user.avatar, username: user.username,
                                        reach: .conversation)
    }
}
