import SwiftUI
import Contacts
import MeeshySDK
import MeeshyUI

/// **Les puces de l'onglet Contact** (#22494, écran P5) : Récents · Amis ·
/// Contacts. La puce Conversations de la planche reste absente tant que la
/// barre ne sait pas envoyer une conversation (loi 3).
nonisolated enum ComposerContactsFilter: String, CaseIterable, Equatable, Sendable {
    case recents
    case friends
    case contacts

    /// Récents n'existe qu'avec des cartes déjà partagées ; Amis, pour un compte.
    static func available(hasRecents: Bool, friendsOffered: Bool) -> [ComposerContactsFilter] {
        allCases.filter { filter in
            switch filter {
            case .recents: return hasRecents
            case .friends: return friendsOffered
            case .contacts: return true
            }
        }
    }

    static func shown(chosen: ComposerContactsFilter?, among available: [ComposerContactsFilter]) -> ComposerContactsFilter {
        guard let chosen, available.contains(chosen) else { return available.first ?? .contacts }
        return chosen
    }

    var label: String {
        switch self {
        case .recents: return String(localized: "composer.contacts.filter.recents", defaultValue: "Récents", bundle: .main)
        case .friends: return String(localized: "composer.contacts.filter.friends", defaultValue: "Amis", bundle: .main)
        case .contacts: return String(localized: "composer.contacts.filter.contacts", defaultValue: "Contacts", bundle: .main)
        }
    }

    static var rowLabel: String {
        String(localized: "composer.contacts.filter.row", defaultValue: "Filtrer les contacts", bundle: .main)
    }
}

/// Ce que la barre sert à l'onglet Contact : la puce choisie et les cartes déjà partagées, lues à l'ouverture du panneau.
struct ComposerContactsWiring {
    var filter: ComposerContactsFilter?
    var onFilter: (ComposerContactsFilter) -> Void
    var available: [ComposerContactsFilter]
    var recentIds: [String]

    var shown: ComposerContactsFilter { ComposerContactsFilter.shown(chosen: filter, among: available) }

    var filters: MeeshyAddPanelFilters {
        MeeshyAddPanelFilters(
            chips: available.map { MeeshyChip(id: $0.rawValue, title: $0.label) },
            selection: [shown.rawValue],
            label: ComposerContactsFilter.rowLabel
        ) { _, tapped in
            if let filter = ComposerContactsFilter(rawValue: tapped) { onFilter(filter) }
        }
    }

    var page: ComposerContactsPageState { ComposerContactsPageState(filter: shown, recentIds: recentIds) }

    @MainActor
    static func bar(offer: ComposerAttachmentOffer, selection: Binding<ComposerDrawerSelection>,
                    isGuest: Bool) -> ComposerContactsWiring? {
        guard offer.contact else { return nil }
        let recentIds = selection.wrappedValue.recents.contactIds
        return ComposerContactsWiring(
            filter: selection.wrappedValue.contactsFilter,
            onFilter: { selection.wrappedValue.contactsFilter = $0 },
            available: ComposerContactsFilter.available(hasRecents: !recentIds.isEmpty, friendsOffered: !isGuest),
            recentIds: recentIds
        )
    }
}

/// Ce que la page lit du panneau ; sans lui (un hôte sans puces), la liste du carnet seule.
nonisolated struct ComposerContactsPageState: Equatable, Sendable {
    var filter: ComposerContactsFilter
    var recentIds: [String]
}

private struct ComposerContactsPageStateKey: EnvironmentKey {
    static let defaultValue: ComposerContactsPageState? = nil
}

extension EnvironmentValues {
    var composerContacts: ComposerContactsPageState? {
        get { self[ComposerContactsPageStateKey.self] }
        set { self[ComposerContactsPageStateKey.self] = newValue }
    }
}

/// **La poignée par lettre** : un repère par initiale, dans l'ordre de la liste ;
/// accents et casse repliés, tout ce qui ne commence pas par une lettre latine sous « # ».
nonisolated enum ComposerContactLetters {
    struct Mark: Equatable, Sendable {
        let letter: String
        let targetId: String
    }

    static let other = "#"

    static func letter(of name: String) -> String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let first = trimmed.first else { return other }
        let folded = String(first).folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil).uppercased()
        guard folded.count == 1, let scalar = folded.unicodeScalars.first, ("A"..."Z").contains(scalar) else { return other }
        return folded
    }

    static func marks(for entries: [(id: String, name: String)]) -> [Mark] {
        entries.reduce(into: [Mark]()) { marks, entry in
            let letter = letter(of: entry.name)
            if !marks.contains(where: { $0.letter == letter }) { marks.append(Mark(letter: letter, targetId: entry.id)) }
        }
    }

    @MainActor
    static func panelMarks(_ marks: [Mark], label: String, jump: @escaping (String) -> Void) -> MeeshyAddPanelMarks {
        MeeshyAddPanelMarks(marks: marks.map { MeeshyAddPanelMark(id: $0.letter, label: $0.letter) },
                            current: nil, label: label) { mark in
            if let target = marks.first(where: { $0.letter == mark.id }) { jump(target.targetId) }
        }
    }
}

/// **Les amis acceptés**, servis depuis le cache des amis (le même que la liste de contacts et le `@`), réchauffés
/// en silence ; la présence est celle que la passerelle sert, donc déjà passée par la loi de visibilité.
nonisolated enum ComposerFriendRows {
    static func served(_ friends: [FriendRequestUser], me: String?) -> [FriendRequestUser] {
        friends.filter { $0.id != me }
            .sorted { $0.shownName.localizedStandardCompare($1.shownName) == .orderedAscending }
    }

    @MainActor
    static func cached() async -> [FriendRequestUser] {
        let store = await CacheCoordinator.shared.friends
        let cached = await store.loadIgnoringExpiry(for: FriendshipCache.PersistenceKeys.friendsList)?.items ?? []
        return served(cached, me: AuthManager.shared.currentUser?.id)
    }

    @MainActor
    static func refreshed() async -> [FriendRequestUser] {
        _ = await MentionContactsStore.shared.refreshIfNeeded()
        return await cached()
    }
}

/// **La carte d'un ami partagé** (décision par défaut de #22494) : son nom de profil et son adresse
/// `meeshy.me/@pseudo` — jamais un numéro, une adresse e-mail, ni le nom personnel que le lecteur lui donne.
nonisolated enum ComposerFriendCard {
    static func contact(for friend: FriendRequestUser) -> CNMutableContact? {
        guard let link = ProfileLink(username: friend.username) else { return nil }
        let card = CNMutableContact()
        card.givenName = friend.name
        card.urlAddresses = [CNLabeledValue(label: "Meeshy", value: link.url.absoluteString as NSString)]
        return card
    }
}
