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
        ComposerContactIndex(entries).marks
    }

    /// `current` : la lettre de la PREMIÈRE rangée visible (décision 12), que la poignée montre et que VoiceOver lit.
    @MainActor
    static func panelMarks(_ marks: [Mark], current: String?, label: String,
                           jump: @escaping (String) -> Void) -> MeeshyAddPanelMarks {
        MeeshyAddPanelMarks(marks: marks.map { MeeshyAddPanelMark(id: $0.letter, label: $0.letter) },
                            current: current, label: label) { mark in
            if let target = marks.first(where: { $0.letter == mark.id }) { jump(target.targetId) }
        }
    }
}

/// **Les repères d'une liste, calculés UNE fois au chargement** : les lettres et, pour chaque rangée,
/// sa lettre et son rang. Le repli des accents d'un carnet de milliers de fiches ne se refait pas à chaque `body`.
nonisolated struct ComposerContactIndex: Equatable, Sendable {
    let marks: [ComposerContactLetters.Mark]
    private let letters: [String: String]
    private let ranks: [String: Int]

    static let empty = ComposerContactIndex([])

    init(_ entries: [(id: String, name: String)]) {
        let letters = entries.map { (id: $0.id, letter: ComposerContactLetters.letter(of: $0.name)) }
        self.marks = letters.reduce(into: [ComposerContactLetters.Mark]()) { marks, entry in
            if !marks.contains(where: { $0.letter == entry.letter }) {
                marks.append(ComposerContactLetters.Mark(letter: entry.letter, targetId: entry.id))
            }
        }
        self.letters = Dictionary(letters.map { ($0.id, $0.letter) }, uniquingKeysWith: { first, _ in first })
        self.ranks = Dictionary(letters.enumerated().map { ($0.element.id, $0.offset) }, uniquingKeysWith: { first, _ in first })
    }

    func letter(of id: String?) -> String? { id.flatMap { letters[$0] } }

    func rank(of id: String) -> Int? { ranks[id] }
}

/// **La première rangée visible** : les rangées à l'écran et leur rang ; celle du plus petit rang est en haut.
nonisolated struct ComposerContactVisibleTop: Equatable, Sendable {
    static let space = "composer.contacts.list"

    /// Une rangée compte tant que son bas reste sous le haut de la liste.
    static func reachesList(rowMaxY: CGFloat) -> Bool { rowMaxY > 1 }

    private var visible: [String: Int] = [:]
    private(set) var topId: String?

    /// Rend `true` quand la rangée du haut a changé.
    @discardableResult
    mutating func appear(_ id: String, rank: Int) -> Bool {
        visible[id] = rank
        return settle()
    }

    @discardableResult
    mutating func disappear(_ id: String) -> Bool {
        guard visible.removeValue(forKey: id) != nil else { return false }
        return settle()
    }

    mutating func reset() {
        visible = [:]
        topId = nil
    }

    private mutating func settle() -> Bool {
        let next = visible.min { $0.value < $1.value }?.key
        guard next != topId else { return false }
        topId = next
        return true
    }
}

/// La boîte de la première rangée visible : chaque rangée qui paraît la met à jour sans réévaluer la page ;
/// seul un changement de LETTRE en sort.
@MainActor
final class ComposerContactVisibleTopBox {
    private var top = ComposerContactVisibleTop()

    nonisolated deinit {}

    var topId: String? { top.topId }

    func appear(_ id: String, rank: Int) -> Bool { top.appear(id, rank: rank) }

    func disappear(_ id: String) -> Bool { top.disappear(id) }

    func reset() { top.reset() }
}

/// **L'état d'une liste lue au réseau** : rien encore ⇒ squelette ; vide pendant que le réseau répond ⇒ squelette ;
/// vide et confirmé ⇒ « aucun » ; vide après un échec ⇒ injoignable, jamais « aucun ». Des rangées ⇒ la liste, toujours.
nonisolated enum ComposerListPhase: Equatable, Sendable {
    case loading
    case list
    case empty
    case unreachable

    static func of(count: Int?, settled: Bool, confirmed: Bool) -> ComposerListPhase {
        guard let count else { return .loading }
        if count > 0 { return .list }
        if !settled { return .loading }
        return confirmed ? .empty : .unreachable
    }
}

/// **Ce que Récents relit du carnet** : des fiches, des cartes partagées qui n'y sont plus, ou un carnet illisible.
nonisolated enum ComposerRecentsLoad: Equatable, Sendable {
    case rows([ComposerContactRow])
    case gone
    case unreadable

    init(read: [ComposerContactRow]?) {
        switch read {
        case nil: self = .unreadable
        case let rows? where rows.isEmpty: self = .gone
        case let rows?: self = .rows(rows)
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

    /// Les amis après réchauffe, et si la liste est confirmée (cache frais ou serveur) plutôt que laissée par un échec.
    @MainActor
    static func refreshed() async -> (rows: [FriendRequestUser], confirmed: Bool) {
        _ = await MentionContactsStore.shared.refreshIfNeeded()
        return (await cached(), MentionContactsStore.shared.isConfirmed)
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
