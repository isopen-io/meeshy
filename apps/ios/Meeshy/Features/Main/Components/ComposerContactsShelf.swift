import SwiftUI
import Contacts
import MeeshySDK
import MeeshyUI

/// **Les puces de l'onglet Contact** (#22494, écran P5) : Récents · Amis ·
/// Contacts. La puce Conversations de la planche reste absente tant que la
/// barre ne sait pas envoyer une conversation (loi 3).
nonisolated enum ComposerContactsFilter: Hashable, Sendable {
    case recents
    case friends
    case contacts
    /// Mes amis d'un cercle donné (#26246).
    case circle(RelationLevel)
    /// Tous les résultats d'une recherche, sans puce : ce qu'ouvre « Chercher partout ».
    case everywhere

    private static let circlePrefix = "circle:"

    var chipId: String {
        switch self {
        case .recents: return "recents"
        case .friends: return "friends"
        case .contacts: return "contacts"
        case .circle(let level): return Self.circlePrefix + level.rawValue
        case .everywhere: return "everywhere"
        }
    }

    /// La puce touchée, parmi celles qui sont servies.
    static func chosen(chipId: String, among available: [ComposerContactsFilter]) -> ComposerContactsFilter? {
        available.first { $0.chipId == chipId }
    }

    /// Récents n'existe qu'avec des cartes déjà partagées ; Amis et les cercles, pour un compte.
    static func available(hasRecents: Bool, friendsOffered: Bool, circles: [RelationLevel] = []) -> [ComposerContactsFilter] {
        (hasRecents ? [.recents] : [])
            + (friendsOffered ? [.friends] : [])
            + [.contacts]
            + (friendsOffered ? circles.map(ComposerContactsFilter.circle) : [])
    }

    /// Les cercles où j'ai quelqu'un, du plus proche au plus large. « Ami » n'en est pas : Amis les montre déjà tous.
    static func circles(of levels: [RelationLevel?]) -> [RelationLevel] {
        Set(levels.compactMap { $0 }).subtracting([.friend, .public]).sorted(by: >)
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
        case .circle(let level): return CircleLevelNames.title(of: level)
        case .everywhere: return ""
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
    var query = ""
    /// « Chercher partout » : tient tant qu'un texte est écrit, puis rend la puce d'avant.
    var searchesEverywhere = false
    var onCircles: ([RelationLevel]) -> Void = { _ in }
    var onEverywhere: () -> Void = {}
    var onClearSearch: () -> Void = {}

    var shown: ComposerContactsFilter {
        if searchesEverywhere, !ComposerContactQuery(query).isEmpty { return .everywhere }
        return ComposerContactsFilter.shown(chosen: filter, among: available)
    }

    var filters: MeeshyAddPanelFilters {
        MeeshyAddPanelFilters(
            chips: available.map { MeeshyChip(id: $0.chipId, title: $0.label) },
            selection: [shown.chipId],
            label: ComposerContactsFilter.rowLabel
        ) { _, tapped in
            if let filter = ComposerContactsFilter.chosen(chipId: tapped, among: available) { onFilter(filter) }
        }
    }

    var page: ComposerContactsPageState { ComposerContactsPageState(filter: shown, recentIds: recentIds, query: query, offersFriends: available.contains(.friends),
                                  onCircles: onCircles, onEverywhere: onEverywhere, onClearSearch: onClearSearch) }

    @MainActor
    static func bar(offer: ComposerAttachmentOffer, selection: Binding<ComposerDrawerSelection>,
                    isGuest: Bool) -> ComposerContactsWiring? {
        guard offer.contact else { return nil }
        let recentIds = selection.wrappedValue.recents.contactIds
        return ComposerContactsWiring(
            filter: selection.wrappedValue.contactsFilter,
            onFilter: {
                selection.wrappedValue.contactsFilter = $0
                selection.wrappedValue.searchesEverywhere.remove(.contact)
            },
            available: ComposerContactsFilter.available(hasRecents: !recentIds.isEmpty, friendsOffered: !isGuest,
                                                        circles: selection.wrappedValue.circles),
            recentIds: recentIds,
            query: selection.wrappedValue.searches[.contact] ?? "",
            searchesEverywhere: selection.wrappedValue.searchesEverywhere.contains(.contact),
            onCircles: { circles in if selection.wrappedValue.circles != circles { selection.wrappedValue.circles = circles } },
            onEverywhere: { selection.wrappedValue.searchesEverywhere.insert(.contact) },
            onClearSearch: { selection.wrappedValue.clearSearch(.contact) }
        )
    }
}

/// Ce que la page lit du panneau ; sans lui (un hôte sans puces), la liste du carnet seule.
struct ComposerContactsPageState {
    var filter: ComposerContactsFilter
    var recentIds: [String]
    var query = ""
    var offersFriends = false
    var onCircles: ([RelationLevel]) -> Void = { _ in }
    var onEverywhere: () -> Void = {}
    var onClearSearch: () -> Void = {}
}

/// **Chercher dans les contacts** (#26246) : sur le téléphone, sans accent ni casse, chaque mot tapé devant se
/// retrouver dans l'un des textes de la rangée. Un texte vide garde tout.
nonisolated struct ComposerContactQuery: Equatable, Sendable {
    private let words: [String]

    init(_ text: String) {
        words = Self.folded(text).split(whereSeparator: \.isWhitespace).map(String.init)
    }

    var isEmpty: Bool { words.isEmpty }

    func matches(_ texts: [String?]) -> Bool { matches(folded: Self.haystack(texts)) }

    func matches(folded haystack: String) -> Bool { words.allSatisfy(haystack.contains) }

    /// Ce qu'une rangée offre à la recherche, replié UNE fois au chargement : un carnet de milliers de fiches ne se
    /// replie pas à chaque lettre.
    static func haystack(_ texts: [String?]) -> String { folded(texts.compactMap { $0 }.joined(separator: "\n")) }

    private static func folded(_ text: String) -> String {
        text.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
    }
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
