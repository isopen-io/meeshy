import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La section Amis rangée : le tri, les filtres, les en-têtes (vue Amis v3, L1–L5, M1, #22739)
//
// La vue Amis et « Mes amis » ne rangent rien elles-mêmes : elles remettent leurs amis, le tri gardé sur l'appareil, le
// filtre demandé et ce qu'elles savent de chacun (`FriendsOrderFacts`) ; la règle rend ce que le rail et la liste
// posent. Le tri range partout où mes amis paraissent ; les puces de filtre, les en-têtes et l'index ne se posent que
// lorsque leur section est seule à l'écran. Pendant une recherche, l'ordre de la recherche reste : ni tri, ni filtre,
// ni en-tête.

/// Mes amis tels que l'écran les pose.
nonisolated struct FriendsArrangement: Equatable {
    /// Les tris du menu « Classer », dans son ordre : ceux dont la donnée est servie pour au moins un ami.
    let available: [FriendsOrderKey]
    /// Le tri en vigueur.
    let choice: FriendsOrderChoice
    /// Les puces de filtre ; vide : la rangée ne se pose pas.
    let chips: [FriendsFilterChip]
    /// Le filtre en vigueur.
    let filter: FriendsFilter
    /// Les amis que le filtre retient, rangés par le tri.
    let friends: [FriendRequestUser]
    /// Les mêmes, sous leurs en-têtes ; `nil` : la liste se pose sans en-tête.
    let groups: [FriendsOrderGroup<FriendRequestUser>]?

    /// « Classer » se pose dès qu'il y a de quoi ranger : deux amis au moins.
    static let minimumToOrder = 2

    /// - Parameters:
    ///   - stored: le tri gardé sur l'appareil.
    ///   - requestedFilter: la puce de filtre touchée ; elle retombe sur « Tous » si elle ne paraît plus.
    ///   - alone: la section de mes amis est seule à l'écran (sa puce du rail est active).
    ///   - filters: l'écran porte la rangée de filtres (la vue Amis ; « Mes amis » ne la porte pas).
    ///   - facts: ce que la vue sait de chaque ami — rien n'est deviné.
    static func make(
        friends: [FriendRequestUser],
        stored: FriendsOrderChoice?,
        requestedFilter: FriendsFilter = .all,
        alone: Bool,
        filters: Bool = true,
        isSearching: Bool,
        locale: Locale = .current,
        facts: (FriendRequestUser) -> FriendsOrderFacts
    ) -> FriendsArrangement {
        let read = Dictionary(friends.map { ($0.id, facts($0)) }, uniquingKeysWith: { first, _ in first })
        let known: (FriendRequestUser) -> FriendsOrderFacts = { read[$0.id] ?? FriendsOrderFacts(name: $0.shownName) }
        let available = FriendsOrder.available(friends, facts: known)
        let choice = FriendsOrder.resolve(stored: stored, available: available)
        guard !isSearching else {
            return FriendsArrangement(available: available, choice: choice, chips: [], filter: .all, friends: friends, groups: nil)
        }
        let chips = alone && filters
            ? FriendsFilters.chips(friends, circle: { known($0).circle }, online: { known($0).online })
            : []
        let filter = FriendsFilters.resolve(requestedFilter, among: chips)
        let retained = FriendsFilters.apply(filter, to: friends, circle: { known($0).circle }, online: { known($0).online })
        let ordered = FriendsOrder.ordered(retained, by: choice, locale: locale, facts: known)
        let headed = alone && FriendsOrder.sections(for: choice.key) != .flat
        return FriendsArrangement(
            available: available,
            choice: choice,
            chips: chips,
            filter: filter,
            friends: ordered,
            groups: headed ? FriendsOrder.groups(ordered, key: choice.key, facts: known) : nil
        )
    }

    /// Sous l'alphabet : les groupes de lettres, tels que la liste et l'index les lisent.
    var letterGroups: [AlphabetGroup<FriendRequestUser>]? {
        guard choice.key == .alphabet, let groups else { return nil }
        return groups.compactMap { group in
            guard case .letter(let letter)? = group.header else { return nil }
            return AlphabetGroup(letter: letter, items: group.items)
        }
    }

    /// Sous le cercle : un groupe par niveau, du plus proche au moins proche ; les amis sans cercle servi suivent, sans
    /// en-tête.
    var circleGroups: [FriendsOrderGroup<FriendRequestUser>]? {
        choice.key == .circle ? groups : nil
    }

    /// L'index alphabétique se pose : sous l'alphabet seulement, sur une liste assez longue pour défiler.
    func showsIndex(isSearching: Bool) -> Bool {
        letterGroups != nil && AlphabetIndex.showsRail(entries: friends.count, isSearching: isSearching)
    }

    /// « Classer » se pose : hors recherche, avec de quoi ranger.
    static func showsOrder(friends: Int, isSearching: Bool) -> Bool {
        !isSearching && friends >= minimumToOrder
    }

    /// Le tri que l'appareil garde quand on touche une entrée du menu : un autre tri part dans son sens naturel.
    func choosing(_ key: FriendsOrderKey) -> FriendsOrderChoice {
        key == choice.key ? choice : FriendsOrderChoice(key: key, reversed: false)
    }

    /// « Inverser l'ordre » : le même tri, retourné.
    func reversing(_ reversed: Bool) -> FriendsOrderChoice {
        FriendsOrderChoice(key: choice.key, reversed: reversed)
    }
}

/// Ce qu'un écran sait d'un ami, pour le ranger : son nom affiché, sa série, mon cercle avec lui, sa présence. Le
/// niveau, le rang et l'ancienneté ne sont pas servis avec la liste d'amis : leurs tris ne paraissent pas au menu.
enum FriendsKnownFacts {
    /// À lire sous `LivePresence` : la présence suit le direct.
    static func of(_ friend: FriendRequestUser, flames: FriendFlameDirectory, circles: AvatarCircleLevels) -> FriendsOrderFacts {
        let presence = PresenceManager.shared.resolvedState(userId: friend.id, isOnline: friend.isOnline, lastActiveAt: friend.lastActiveAt)
        return FriendsOrderFacts(
            name: friend.shownName,
            streakDays: FriendRowFlame.days(flames.snapshot(for: friend.id)),
            circle: circles.level(for: friend.id),
            online: presence == .online,
            lastActiveAt: friend.lastActiveAt
        )
    }
}

// MARK: - Les mots

/// Les mots du classement.
enum FriendsOrderCopy {
    /// Le glyphe de tri de la puce « Classer ».
    static let glyph = "arrow.up.arrow.down"

    static var action: String {
        String(localized: "friends.order.action", defaultValue: "Classer", bundle: .main)
    }

    static var reverse: String {
        String(localized: "friends.order.reverse", defaultValue: "Inverser l'ordre", bundle: .main)
    }

    /// Ce que VoiceOver lit de la puce : « Classer : Alphabet ».
    static func spoken(_ key: FriendsOrderKey) -> String {
        String(format: String(localized: "friends.order.spoken", defaultValue: "Classer : %@", bundle: .main), title(key))
    }

    static func title(_ key: FriendsOrderKey) -> String {
        switch key {
        case .alphabet: return String(localized: "friends.order.alphabet", defaultValue: "Alphabet", bundle: .main)
        case .streak: return String(localized: "friends.order.streak", defaultValue: "Série", bundle: .main)
        case .level: return String(localized: "friends.order.level", defaultValue: "Niveau", bundle: .main)
        case .rank: return String(localized: "friends.order.rank", defaultValue: "Rang", bundle: .main)
        case .seniority: return String(localized: "friends.order.seniority", defaultValue: "Ancienneté", bundle: .main)
        case .circle: return String(localized: "friends.order.circle", defaultValue: "Cercle", bundle: .main)
        case .activity: return String(localized: "friends.order.activity", defaultValue: "Activité récente", bundle: .main)
        }
    }

    static func symbol(_ key: FriendsOrderKey) -> String {
        switch key {
        case .alphabet: return "textformat.abc"
        case .streak: return "flame"
        case .level: return "chart.bar"
        case .rank: return "rosette"
        case .seniority: return "calendar"
        case .circle: return "person.2"
        case .activity: return "clock"
        }
    }
}

/// Les mots des filtres de la section Amis.
enum FriendsFilterCopy {
    /// Le nom de la rangée, lu par VoiceOver.
    static var label: String {
        String(localized: "friends.filter.label", defaultValue: "Filtres des amis", bundle: .main)
    }

    static func title(_ filter: FriendsFilter) -> String {
        switch filter {
        case .all: return String(localized: "friends.filter.all", defaultValue: "Tous", bundle: .main)
        case .circle(let level): return title(of: level)
        case .online: return String(localized: "friends.filter.online", defaultValue: "En ligne", bundle: .main)
        }
    }

    /// Le nom d'un cercle d'amis, au pluriel : la puce de filtre et l'en-tête du tri par cercle.
    static func title(of level: RelationLevel) -> String {
        switch level {
        case .blood: return String(localized: "friends.filter.blood", defaultValue: "Sang", bundle: .main)
        case .close: return String(localized: "friends.filter.close", defaultValue: "Proches", bundle: .main)
        case .friend: return String(localized: "friends.filter.friend", defaultValue: "Amis", bundle: .main)
        case .acquaintance: return String(localized: "friends.filter.acquaintance", defaultValue: "Connaissances", bundle: .main)
        case .community, .public: return CircleLevelNames.title(of: level)
        }
    }
}

// MARK: - « Classer », la première puce du rail (L1–L2)

/// La puce « Classer » : le glyphe de tri et le tri en vigueur, sur la face d'une puce du kit. La toucher ouvre le
/// menu des tris servis — celui en vigueur coché —, puis « Inverser l'ordre ». VoiceOver lit « Classer : Alphabet » ;
/// chaque entrée du menu annonce son état.
struct FriendsOrderChip: View {
    let arrangement: FriendsArrangement
    let onChoose: (FriendsOrderChoice) -> Void

    private static let chip = "order"

    var body: some View {
        MeeshyChipRow(
            [MeeshyChip(id: Self.chip, title: FriendsOrderCopy.title(arrangement.choice.key),
                        systemImage: FriendsOrderCopy.glyph, trailing: .chevron, kind: .menu)],
            selection: [],
            label: FriendsOrderCopy.action,
            mode: .actions,
            layout: .equal,
            surface: .theme,
            size: .compact,
            onChange: { _, _ in }
        )
        .fixedSize()
        // La face est celle du kit ; le geste est au menu natif posé dessus, à la cible de 44 pt.
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .overlay { menu }
    }

    private var menu: some View {
        Menu {
            Picker(FriendsOrderCopy.action, selection: key) {
                ForEach(arrangement.available, id: \.self) { entry in
                    Label(FriendsOrderCopy.title(entry), systemImage: FriendsOrderCopy.symbol(entry))
                        .tag(entry)
                        .accessibilityIdentifier("friends.order.\(entry.rawValue)")
                }
            }
            .pickerStyle(.inline)
            Toggle(isOn: reversed) {
                Label(FriendsOrderCopy.reverse, systemImage: FriendsOrderCopy.glyph)
            }
            .accessibilityIdentifier("friends.order.reverse")
        } label: {
            Color.clear
                .frame(minHeight: MeeshyControlSize.tapTarget)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(FriendsOrderCopy.spoken(arrangement.choice.key))
        .accessibilityIdentifier("friends.order")
    }

    private var key: Binding<FriendsOrderKey> {
        Binding(get: { arrangement.choice.key }, set: { onChoose(arrangement.choosing($0)) })
    }

    private var reversed: Binding<Bool> {
        Binding(get: { arrangement.choice.reversed }, set: { onChoose(arrangement.reversing($0)) })
    }
}

// MARK: - Les filtres de la section Amis (M1)

/// La seconde rangée de puces, quand la section Amis est seule à l'écran : « Tous », puis les cercles et « En ligne »
/// qui comptent des amis, chacun avec son compte.
struct FriendsFilterRow: View {
    let chips: [FriendsFilterChip]
    let filter: FriendsFilter
    let onSelect: (FriendsFilter) -> Void

    var body: some View {
        MeeshyChipRow(
            chips.map(chip(for:)),
            selection: [filter],
            label: FriendsFilterCopy.label,
            surface: .theme,
            size: .compact,
            inset: MeeshySpacing.lg,
            onChange: { _, tapped in onSelect(tapped) }
        )
        .padding(.vertical, MeeshySpacing.xs)
        .accessibilityIdentifier("friends.filter")
    }

    private func chip(for chip: FriendsFilterChip) -> MeeshyChip<FriendsFilter> {
        let name = FriendsFilterCopy.title(chip.filter)
        return MeeshyChip(
            id: chip.filter,
            title: SectionRailCopy.title(name, count: chip.count),
            accessibilityLabel: SectionRailCopy.spoken(name, count: chip.count),
            accessibilityIdentifier: "friends.filter.\(chip.filter.key)"
        )
    }
}

// MARK: - L'en-tête d'un cercle (L5)

/// L'en-tête d'un niveau sous le tri par cercle : son nom seul, en-tête pour VoiceOver. La coque de l'en-tête de lettre.
struct FriendsCircleHeader: View, Equatable {
    let level: RelationLevel

    @Environment(\.colorScheme) private var colorScheme

    /// Feuille : seul le niveau compte, le thème passe par l'environnement.
    static func == (lhs: FriendsCircleHeader, rhs: FriendsCircleHeader) -> Bool {
        lhs.level == rhs.level
    }

    var body: some View {
        Text(verbatim: FriendsFilterCopy.title(of: level))
            .font(.footnote.weight(.bold))
            .foregroundStyle(colorScheme == .dark ? MeeshyColors.indigo300 : MeeshyColors.indigo600)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.top, MeeshySpacing.sm)
            .padding(.bottom, MeeshySpacing.xxs)
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier("friends.circle.\(level.rawValue.lowercased())")
    }
}
