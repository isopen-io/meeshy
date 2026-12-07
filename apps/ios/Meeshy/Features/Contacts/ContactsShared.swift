import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Tab Definitions

/// Ce que `Route.contacts` désigne. Le hub People (`ContactsHubView`) ne porte plus que
/// les appels et le clavier (`hubTabs`). « Mes cercles » (`.circles`) s'ouvre par le bouton
/// Cercles de l'en-tête de la vue Amis ; « Mes amis » (`.contacts`) vit dans sa section « Amis ».
/// Leurs routes restent servies pour les liens existants et mènent à leurs écrans
/// (`PeopleRouteDestination`).
enum PeopleTab: String, CaseIterable, Hashable {
    case calls = "Appels"
    case keypad = "Clavier"
    case contacts = "Contacts"
    case circles = "Cercles"

    /// Les onglets du hub, dans l'ordre.
    static let hubTabs: [PeopleTab] = [.calls, .keypad]

    var icon: String {
        switch self {
        case .calls: return "phone.fill"
        case .keypad: return "circle.grid.3x3.fill"
        case .contacts: return "person.2.fill"
        case .circles: return "circle.circle.fill"
        }
    }

    /// Localized display name. The raw enum value stays the stable French key
    /// used for `.tag`/persistence; the hub's header, its tab bar and
    /// `Route.contacts(_:).displayTitle` all read this instead.
    var title: String {
        switch self {
        case .calls:
            return String(localized: "contacts.tab.calls", defaultValue: "Appels", bundle: .main)
        case .keypad:
            return String(localized: "contacts.tab.keypad", defaultValue: "Clavier", bundle: .main)
        case .contacts:
            return String(localized: "friends.network.friends.title", defaultValue: "Mes amis", bundle: .main)
        case .circles:
            return String(localized: "friends.network.circles.title", defaultValue: "Mes cercles", bundle: .main)
        }
    }
}

/// La section de la vue Amis (`PeopleDiscoveryView`) que désigne un lien (`Route.peopleDiscovery(DiscoveryTab)`).
///
/// La vue Amis n'a plus d'onglets (#21317) : ces valeurs ne survivent que pour les liens existants.
/// `discover` et `requests` mènent au haut de la liste (« À répondre » y est la première section),
/// `blocked` ouvre la feuille des personnes bloquées (`FriendsPanel`).
enum DiscoveryTab: String, CaseIterable, Hashable {
    case discover = "Decouvrir"
    case requests = "Demandes"
    case blocked = "Bloques"
}

/// Le sens d'une section de demandes de la vue Amis : reçues (« À répondre ») ou envoyées (« En attente »).
enum RequestFilter: String, CaseIterable {
    case received = "Recues"
    case sent = "Envoyees"
}

// MARK: - Load State
//
// `LoadState` lives in MeeshySDK (`Cache/LoadState.swift`) and is the
// single source of truth across the app — Contacts, Conversations, Feed
// all share the same set of cases. The local re-declaration that used
// to live here is gone; consumers `import MeeshySDK` to get it.

extension LoadState {
    /// Projection « liste » d'un état `CacheFirstLoader` : un cache (frais ou
    /// périmé) vaut chargé, l'erreur porte le message de l'écran. Partagée par
    /// `BlockedViewModel` et `CallsViewModel`, dont les deux `setLoadState`
    /// réduisaient le même jeu de cas côte à côte.
    func collapsedForList(errorMessage: String) -> LoadState {
        switch self {
        case .cachedFresh, .cachedStale, .loaded: return .loaded
        case .loading: return .loading
        case .offline: return .offline
        case .error: return .error(errorMessage)
        case .idle: return .idle
        }
    }
}

// MARK: - Call Direction Label

extension CallDirection {
    /// Libellé localisé de la direction d'un appel, partagé par la fiche
    /// détail (`CallDetailSheet.statusLine`) et la ligne du journal
    /// (`CallJournalRow.rowAccessibilityLabel`).
    var localizedLabel: String {
        switch self {
        case .outgoing: return String(localized: "calls.direction.outgoing", defaultValue: "appel émis", bundle: .main)
        case .incoming, .unknown: return String(localized: "calls.direction.incoming", defaultValue: "appel reçu", bundle: .main)
        case .missed: return String(localized: "calls.direction.missed", defaultValue: "appel manqué", bundle: .main)
        }
    }
}

// MARK: - Date Extension

extension Date {
    var relativeTimeString: String {
        RelativeTimeFormatter.longString(for: self)
    }
}

// MARK: - Collapsing-header scroll plumbing
//
// Each Contacts tab reports its vertical scroll offset up to `ContactsHubView`
// so the hub's `CollapsibleHeader` collapses while the tab chips and the search
// bar stay pinned below the header.
//
// Usage in a tab:
// ```
// ScrollView {
//     ContactsScrollSentinel()   // first child
//     ...content...
// }
// .reportsContactsScroll(active: isActive, onChange: onScrollOffsetChange)
// ```

enum ContactsScrollOffset {
    static let space = "contactsScroll"
}

struct ContactsScrollOffsetKey: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value = nextValue()
    }
}

/// Zero-height marker placed as the FIRST child inside a `ScrollView`'s content.
/// Reports the content top within the scroll viewport: `0` at rest, negative once
/// scrolled up.
/// It also carries the room left under the resting floating discs (#22115), BELOW the marker: the reserve is
/// content, so the reported offset stays `0` at rest and the collapsing header reacts from the first point.
struct ContactsScrollSentinel: View {
    var body: some View {
        VStack(spacing: 0) {
            GeometryReader { proxy in
                Color.clear.preference(
                    key: ContactsScrollOffsetKey.self,
                    value: proxy.frame(in: .named(ContactsScrollOffset.space)).minY
                )
            }
            .frame(height: 0)
            FloatingDiscsReserve()
        }
    }
}

extension View {
    /// Apply to a `ScrollView` whose first child is a `ContactsScrollSentinel`: forwards the offset (only while
    /// `active`) to the hub's collapsing header, and starts the list under the resting floating discs (#22115).
    func reportsContactsScroll(active: Bool, onChange: @escaping (CGFloat) -> Void) -> some View {
        modifier(ContactsScrollReporting(active: active, onChange: onChange))
    }
}

/// Holds whether the list rests, written only when that flips, so the floating-disc reserve re-reads the list
/// top at rest and never while the collapsing header follows the finger.
private struct ContactsScrollReporting: ViewModifier {
    let active: Bool
    let onChange: (CGFloat) -> Void
    @State private var isAtRest = true

    func body(content: Content) -> some View {
        content
            .coordinateSpace(name: ContactsScrollOffset.space)
            // iOS 16–17: the sentinel preference drives the offset.
            .onPreferenceChange(ContactsScrollOffsetKey.self) { report($0) }
            // iOS 18+: no re-fire on scroll there, so read `contentOffset.y` natively (negated, sentinel's sign).
            .trackScrollContentOffset { report(-$0) }
            .clearsFloatingDiscs(isAtRest: isAtRest, isActive: active)
    }

    private func report(_ offset: CGFloat) {
        let rests = FloatingDiscsClearance.isAtRest(scrollOffset: offset)
        if rests != isAtRest { isAtRest = rests }
        if active { onChange(offset) }
    }
}

// MARK: - Friend List Aggregation

/// Single source of truth for building the user's friend (contact) list from
/// their accepted friend requests — the requests accepted in EITHER
/// direction, fetched via `/users/friend-requests?direction=any` so a single
/// page already covers both. Shared by `ContactsListViewModel` (the Contacts
/// directory) and `NewConversationViewModel` (the contact-first conversation
/// picker) so the definition of "who is a contact" never drifts between the
/// two surfaces.
enum FriendListAggregator {
    /// Merges accepted requests into a deduplicated, online-first friend
    /// list. `currentUserId` is excluded defensively so a self-referencing
    /// request can never surface the user as their own contact. Pure
    /// function — no I/O, trivially testable.
    static func aggregate(
        received: [FriendRequest],
        currentUserId: String
    ) -> [FriendRequestUser] {
        var friendMap: [String: FriendRequestUser] = [:]

        for request in received where request.status == "accepted" {
            if let sender = request.sender, sender.id != currentUserId {
                friendMap[sender.id] = sender
            } else if let receiver = request.receiver, receiver.id != currentUserId {
                friendMap[receiver.id] = receiver
            }
        }

        return PeopleOrder.friends(Array(friendMap.values))
    }
}

/// L'ordre des personnes et des demandes de l'annuaire (#22109), en un site. C'est un ordre TOTAL :
/// deux listes égales au contenu près sortent dans le même ordre, quel que soit celui du serveur ou d'un
/// dictionnaire — dont l'ordre d'itération change à chaque lancement de l'app.
nonisolated enum PeopleOrder {
    /// En ligne d'abord, puis l'activité la plus récente, puis le nom affiché (ordre du Finder :
    /// « alice 9 » avant « alice 10 »), puis l'identifiant.
    static func friends(_ friends: [FriendRequestUser]) -> [FriendRequestUser] {
        friends.sorted { a, b in
            let aOnline = a.isOnline ?? false
            let bOnline = b.isOnline ?? false
            if aOnline != bOnline { return aOnline }
            let aDate = a.lastActiveAt ?? .distantPast
            let bDate = b.lastActiveAt ?? .distantPast
            if aDate != bDate { return aDate > bDate }
            let byName = a.shownName.localizedStandardCompare(b.shownName)
            if byName != .orderedSame { return byName == .orderedAscending }
            return a.id < b.id
        }
    }

    /// La plus récente d'abord, puis l'identifiant.
    static func requests(_ requests: [FriendRequest]) -> [FriendRequest] {
        requests.sorted { a, b in
            if a.createdAt != b.createdAt { return a.createdAt > b.createdAt }
            return a.id < b.id
        }
    }
}


// MARK: - Briques partagées de l'annuaire

/// Champ de recherche de l'annuaire. Trois écrans le posaient à l'identique
/// (contacts, répertoire, affiliés) : une seule définition, un seul style.
struct ContactsSearchField: View {
    let placeholder: String
    @Binding var query: String

    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        HStack(spacing: MeeshySpacing.smPlus) {
            Image(systemName: "magnifyingglass")
                .font(.subheadline.weight(.medium))
                .foregroundStyle(theme.textMuted)
                .accessibilityHidden(true)

            TextField(placeholder, text: $query)
                .font(.subheadline)
                .foregroundStyle(theme.textPrimary)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)

            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.subheadline)
                        .foregroundStyle(theme.textMuted)
                }
                .accessibilityLabel(String(localized: "common.clear-search", defaultValue: "Effacer la recherche", bundle: .main))
            }
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.sm)
        .background(theme.inputBackground)
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
    }
}

/// Le rail de sections d'une vue complexe (planche `docs/product/vues-complexes-vue-finale.md`) : la rangée
/// de puces du kit, « Tout » en tête, le compte dans la puce. La règle est `MeeshySectionRail` ; la
/// sélection appartient à l'hôte, qui la reçoit par `onSelect`.
///
/// Identifiants : `<identifier>` pour le rail, `<identifier>.all` puis `<identifier>.<clé>` pour les puces.
struct ContactsSectionRail<Section: Hashable & Sendable>: View {
    let rail: MeeshySectionRail<Section>
    /// Le nom du rail, lu par VoiceOver. Obligatoire.
    let label: String
    let identifier: String
    let title: (Section) -> String
    let count: (Section) -> Int?
    let key: (Section) -> String
    let onSelect: (MeeshySectionRailItem<Section>) -> Void

    var body: some View {
        MeeshyChipRow(
            rail.items.map(chip(for:)),
            selection: [rail.selection],
            label: label,
            surface: .theme,
            size: .compact,
            inset: MeeshySpacing.lg,
            onChange: { _, tapped in onSelect(tapped) }
        )
        .padding(.vertical, MeeshySpacing.xs)
        .accessibilityIdentifier(identifier)
    }

    private func chip(for item: MeeshySectionRailItem<Section>) -> MeeshyChip<MeeshySectionRailItem<Section>> {
        switch item {
        case .all:
            return MeeshyChip(id: item, title: SectionRailCopy.all, accessibilityIdentifier: "\(identifier).all")
        case .section(let section):
            let name = title(section)
            let counted = count(section)
            return MeeshyChip(
                id: item,
                title: SectionRailCopy.title(name, count: counted),
                accessibilityLabel: SectionRailCopy.spoken(name, count: counted),
                accessibilityIdentifier: "\(identifier).\(key(section))"
            )
        }
    }
}

/// Les mots du rail de sections. Le compte suit le libellé (« À répondre · 2 ») et passe par la loi du
/// compte du kit : « 99+ » au-delà de 99, le vrai nombre dit par VoiceOver.
enum SectionRailCopy {
    static var all: String {
        String(localized: "sections.rail.all", defaultValue: "Tout", bundle: .main)
    }

    static func title(_ name: String, count: Int?) -> String {
        guard let count, let shown = MeeshyBadgeCount.text(count) else { return name }
        return String(format: String(localized: "sections.rail.chip.counted", defaultValue: "%1$@ · %2$@", bundle: .main), name, shown)
    }

    static func spoken(_ name: String, count: Int?) -> String? {
        guard let count, let spoken = MeeshyBadgeCount.spoken(count) else { return nil }
        return String(format: String(localized: "sections.rail.chip.counted-a11y", defaultValue: "%1$@, %2$lld", bundle: .main), name, spoken)
    }
}

/// La pastille de filtre de l'annuaire — trois onglets la dessinaient chacun
/// (contacts, répertoire, affiliés).
struct ContactsFilterChip: View {
    let title: String
    let isSelected: Bool
    /// `true` sur CallsTab : cible 44 pt DANS le label (la zone sensible d'un
    /// Button est son label) ; la capsule reste visuellement compacte.
    var hitTarget: Bool = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(isSelected ? Color.white : MeeshyColors.indigo500)
                .padding(.horizontal, MeeshySpacing.mdPlus)
                .padding(.vertical, MeeshySpacing.xsPlus)
                .background(Capsule().fill(isSelected ? MeeshyColors.indigo500 : Color.clear))
                .overlay(Capsule().stroke(isSelected ? Color.clear : MeeshyColors.indigo900.opacity(MeeshyOpacity.medium), lineWidth: 1))
                .frame(minHeight: hitTarget ? 44 : nil)
                .contentShape(Rectangle())
        }
        .accessibilityAddTraits(isSelected ? [.isSelected] : [])
    }
}

/// Un onglet de la barre supérieure d'un hub — icône, titre, badge optionnel,
/// soulignement animé. Partagé par `ContactsHubView.tabButton` et
/// `PeopleDiscoveryView.subTabButton`, qui le peignaient à l'identique.
/// `Selection` porte le type de la valeur observée par `.animation(value:)`
/// (`PeopleTab` ou `DiscoveryTab`) : seule cette valeur diffère entre les deux
/// hôtes.
struct HubTabButton<Selection: Equatable>: View {
    let icon: String
    let title: String
    let badge: Int
    let isSelected: Bool
    let selection: Selection
    let action: () -> Void

    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        Button(action: action) {
            VStack(spacing: MeeshySpacing.xsPlus) {
                HStack(spacing: MeeshySpacing.xs) {
                    Image(systemName: icon)
                        .font(.footnote.weight(.medium))

                    Text(title)
                        .font(.caption.weight(.semibold))
                        .lineLimit(1)

                    if badge > 0 {
                        Text("\(badge)")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(Color.white)
                            .frame(minWidth: 16, minHeight: 16)
                            .background(Circle().fill(MeeshyColors.indigo500))
                    }
                }
                .foregroundColor(isSelected ? MeeshyColors.indigo500 : theme.textMuted)

                Rectangle()
                    .fill(isSelected ? MeeshyColors.indigo500 : Color.clear)
                    .frame(height: 2)
                    .animation(.spring(response: 0.3, dampingFraction: 0.7), value: selection)
            }
            .frame(maxWidth: .infinity)
            .padding(.top, MeeshySpacing.smPlus)
        }
    }
}

/// Ligne « une personne + une action » de l'annuaire : répertoire, relais de
/// recherche plateforme, affiliés. Les trois affichaient le même bloc
/// avatar / nom / identifiant / bouton — une seule vue le rend désormais.
///
/// `Equatable` sur ses seules entrées de VALEUR (les closures en sont
/// exclues) : une cellule ne se réévalue que si la personne qu'elle montre
/// change. `isDark` en fait partie, sinon un basculement de thème laisserait
/// la ligne figée dans les couleurs de l'ancien mode.
struct DirectoryPersonRow: View, Equatable {
    /// Ce que la ligne propose de faire. `write` pour un compte Meeshy,
    /// `invite` pour un contact du carnet qui n'en a pas.
    enum Action: Equatable {
        case write
        case invite

        var icon: String {
            switch self {
            case .write: return "bubble.left.fill"
            case .invite: return "paperplane.fill"
            }
        }

        var title: String {
            switch self {
            case .write:
                return String(localized: "contacts.phonebook.write", defaultValue: "Lui écrire", bundle: .main)
            case .invite:
                return String(localized: "contacts.phonebook.invite", defaultValue: "Inviter", bundle: .main)
            }
        }

        /// L'action principale est pleine, l'invitation reste discrète.
        var isFilled: Bool { self == .write }
    }

    let name: String
    let subtitle: String?
    let avatarURL: String?
    /// La présence SERVIE de la personne (#10956) — `nil` ⇒ aucun point.
    var presence: PresenceState? = nil
    /// Son contour équipé, la référence servie (#10946).
    var ring: ServedProfileDecorItem? = nil
    let action: Action
    /// Complément lu par VoiceOver après le nom (« sur Meeshy », etc.).
    var accessibilityDetail: String?
    let isDark: Bool
    /// L'aperçu de la personne à l'appui long, sur la ligne entière (vue Amis v3, K1) ; `nil` : la ligne n'a pas de
    /// compte Meeshy à montrer (un contact à inviter). Hors de `==` : il porte des gestes, pas une valeur.
    var preview: PersonPreviewMenu? = nil
    let onAction: () -> Void

    private var theme: ThemeManager { ThemeManager.shared }

    static func == (lhs: DirectoryPersonRow, rhs: DirectoryPersonRow) -> Bool {
        lhs.name == rhs.name
            && lhs.subtitle == rhs.subtitle
            && lhs.avatarURL == rhs.avatarURL
            && lhs.presence == rhs.presence
            && lhs.ring == rhs.ring
            && lhs.action == rhs.action
            && lhs.accessibilityDetail == rhs.accessibilityDetail
            && lhs.isDark == rhs.isDark
    }

    var body: some View {
        HStack(spacing: MeeshySpacing.mdPlus) {
            MeeshyAvatar(
                name: name,
                context: .userListItem,
                accentColor: DynamicColorGenerator.colorForName(name),
                avatarURL: avatarURL,
                presenceState: presence,
                ring: ring
            )

            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(name)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(theme.textPrimary)
                    .lineLimit(1)

                if let subtitle, !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(theme.textMuted)
                        .lineLimit(1)
                }
            }

            Spacer(minLength: 8)

            Button(action: onAction) {
                HStack(spacing: MeeshySpacing.xs) {
                    Image(systemName: action.icon).font(.caption2.weight(.bold))
                    Text(action.title).font(.caption.weight(.semibold))
                }
                .foregroundColor(action.isFilled ? .white : MeeshyColors.indigo500)
                .padding(.horizontal, MeeshySpacing.md)
                .padding(.vertical, MeeshySpacing.xsPlus)
                .background(
                    Capsule().fill(action.isFilled ? MeeshyColors.indigo500 : Color.clear)
                )
                .overlay(
                    Capsule().stroke(action.isFilled ? Color.clear : MeeshyColors.indigo500.opacity(MeeshyOpacity.strong), lineWidth: 1)
                )
            }
            .buttonStyle(.plain)
            .accessibilityLabel(action.title)
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .padding(.vertical, MeeshySpacing.md)
        .modifier(PersonPreview(preview))
        .accessibilityElement(children: .contain)
        .accessibilityLabel(accessibilityDetail.map { "\(name), \($0)" } ?? name)
    }
}
