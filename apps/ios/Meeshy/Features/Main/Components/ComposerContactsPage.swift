import SwiftUI
import Contacts
import MeeshySDK
import MeeshyUI

/// Où en est l'accès au carnet pour l'onglet Contact (#22694).
nonisolated enum ComposerContactsAccess: Equatable, Sendable {
    case ask
    case granted
    /// Refusé ou restreint : le sélecteur du système, qui n'exige aucun accès, prend le relais.
    case refused

    init(status: CNAuthorizationStatus) {
        switch status {
        case .notDetermined: self = .ask
        case .authorized: self = .granted
        case .denied, .restricted: self = .refused
        default: self = .granted
        }
    }
}

/// Une ligne de la liste : l'identifiant du carnet, le nom, ce qui permet de la reconnaître.
nonisolated struct ComposerContactRow: Identifiable, Equatable, Sendable {
    let id: String
    let name: String
    let detail: String?

    init(id: String, name: String, detail: String?) {
        self.id = id
        self.name = name
        self.detail = detail
    }

    init(contact: CNContact) {
        let name = Self.name(of: contact)
        let phone = contact.isKeyAvailable(CNContactPhoneNumbersKey) ? contact.phoneNumbers.first?.value.stringValue : nil
        let mail = contact.isKeyAvailable(CNContactEmailAddressesKey) ? contact.emailAddresses.first.map { $0.value as String } : nil
        self.init(id: contact.identifier, name: name, detail: phone ?? mail)
    }

    /// Le prénom et le nom ; à défaut l'organisation (une fiche d'entreprise) ;
    /// à défaut ce que le formateur du système en tire (surnom, phonétique).
    private static func name(of contact: CNContact) -> String {
        let person = [contact.givenName, contact.familyName].filter { !$0.isEmpty }.joined(separator: " ")
        if !person.isEmpty { return person }
        if contact.isKeyAvailable(CNContactOrganizationNameKey), !contact.organizationName.isEmpty {
            return contact.organizationName
        }
        guard contact.areKeysAvailable([CNContactFormatter.descriptorForRequiredKeys(for: .fullName)]) else { return "" }
        return CNContactFormatter.string(from: contact, style: .fullName) ?? ""
    }
}

/// Une carte à la fois : un double toucher ne la joint pas deux fois.
nonisolated struct ComposerContactPickGate: Equatable, Sendable {
    private(set) var joining: String?

    mutating func begin(_ id: String) -> Bool {
        guard joining == nil else { return false }
        joining = id
        return true
    }

    mutating func finish() {
        joining = nil
    }
}

nonisolated enum ComposerContactRows {
    /// Une fiche sans aucun nom (ni personne, ni organisation) ne se reconnaît pas dans une liste : elle reste au sélecteur du système.
    static func served(_ rows: [ComposerContactRow]) -> [ComposerContactRow] {
        rows.filter { !$0.name.isEmpty }
            .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    static var listKeys: [CNKeyDescriptor] {
        let plain = [CNContactGivenNameKey, CNContactFamilyNameKey, CNContactOrganizationNameKey,
                     CNContactPhoneNumbersKey, CNContactEmailAddressesKey] as [CNKeyDescriptor]
        return plain + [CNContactFormatter.descriptorForRequiredKeys(for: .fullName)]
    }

    /// Le carnet, lu hors du fil principal : `enumerateContacts` est synchrone.
    @concurrent
    static func load() async -> [ComposerContactRow] {
        let request = CNContactFetchRequest(keysToFetch: listKeys)
        var rows: [ComposerContactRow] = []
        try? CNContactStore().enumerateContacts(with: request) { contact, _ in
            rows.append(ComposerContactRow(contact: contact))
        }
        return served(rows)
    }

    /// Le nom seul : ce que Récents relit du carnet à l'affichage (#22446).
    static var nameKeys: [CNKeyDescriptor] {
        [CNContactGivenNameKey, CNContactFamilyNameKey, CNContactOrganizationNameKey] as [CNKeyDescriptor]
            + [CNContactFormatter.descriptorForRequiredKeys(for: .fullName)]
    }

    /// Les fiches encore au carnet, dans l'ordre des identifiants, sans
    /// numéro ni adresse ; `nil` si le carnet n'a pas pu être lu.
    @concurrent
    static func rows(ids: [String]) async -> [ComposerContactRow]? {
        let request = CNContactFetchRequest(keysToFetch: nameKeys)
        request.predicate = CNContact.predicateForContacts(withIdentifiers: ids)
        var byId: [String: ComposerContactRow] = [:]
        do {
            try CNContactStore().enumerateContacts(with: request) { contact, _ in
                byId[contact.identifier] = ComposerContactRow(contact: contact)
            }
        } catch {
            return nil
        }
        return ids.compactMap { byId[$0] }.filter { !$0.name.isEmpty }
    }

    /// La fiche entière, pour la carte vCard qui part.
    @concurrent
    static func card(id: String) async -> CNContact? {
        let keys = [CNContactVCardSerialization.descriptorForRequiredKeys()]
        return try? CNContactStore().unifiedContact(withIdentifier: id, keysToFetch: keys)
    }
}

/// **L'onglet Contact, en ligne** (#22694, écran P5 #22494) : la puce du
/// panneau choisit Récents (les cartes déjà partagées), Amis ou Contacts (le
/// carnet) ; un toucher joint la carte et le panneau reste ouvert. Amis et
/// Contacts portent la poignée par lettre. Sans accès au carnet, le sélecteur
/// du système reste à un geste.
struct ComposerContactsPage: View {
    let tint: Color
    let onSelect: (CNContact) -> Void
    let onSystemPicker: () -> Void

    @Environment(\.composerContacts) private var panel
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.avatarCircleLevels) private var circleLevels
    @State private var access = ComposerContactsAccess(status: CNContactStore.authorizationStatus(for: .contacts))
    @State private var rows: [ComposerContactRow]?
    @State private var rowTexts: [String: String] = [:]
    @State private var friendTexts: [String: String] = [:]
    @State private var contactsIndex = ComposerContactIndex.empty
    @State private var recents: ComposerRecentsLoad?
    @State private var friends: [FriendRequestUser]?
    @State private var friendsIndex = ComposerContactIndex.empty
    @State private var friendsSettled = false
    @State private var friendsConfirmed = false
    @State private var friendsOffline = false
    @State private var gate = ComposerContactPickGate()
    @State private var top = ComposerContactVisibleTopBox()
    @State private var topLetter: String?

    private var filter: ComposerContactsFilter { panel?.filter ?? .contacts }
    private var query: ComposerContactQuery { ComposerContactQuery(panel?.query ?? "") }

    var body: some View {
        filteredList
            .task { if offersFriends { await loadFriends() } }
            .task(id: searchesPhonebook) { if searchesPhonebook { await loadContacts() } }
            .adaptiveOnChange(of: circleLevels) { _, _ in reportCircles() }
    }

    private var offersFriends: Bool { panel?.offersFriends ?? false }

    /// Une recherche lit le carnet déjà ouvert à l'app ; elle ne demande jamais l'autorisation.
    private var searchesPhonebook: Bool { access == .granted && !query.isEmpty }

    @ViewBuilder
    private var filteredList: some View {
        switch filter {
        case .friends, .circle: friendsList
        case .recents, .contacts: phonebook
        case .everywhere: everywhereList
        }
    }

    @ViewBuilder
    private var phonebook: some View {
        switch access {
        case .ask:
            block(kind: .empty,
                  title: String(localized: "composer.contacts.ask", defaultValue: "Partager un contact de ton carnet", bundle: .main),
                  verb: String(localized: "composer.contacts.allow", defaultValue: "Autoriser l’accès aux contacts", bundle: .main)) {
                Task { await requestAccess() }
            }
        case .refused:
            refusedBlock
        case .granted where filter == .recents:
            recentsList.task(id: panel?.recentIds) {
                recents = ComposerRecentsLoad(read: await ComposerContactRows.rows(ids: panel?.recentIds ?? []))
            }
        case .granted:
            contactsList.task { await loadContacts() }
        }
    }

    @ViewBuilder
    private var contactsList: some View {
        if let rows, rows.isEmpty {
            pickerBlock(kind: .empty,
                        title: String(localized: "composer.contacts.empty", defaultValue: "Aucun contact dans le carnet", bundle: .main))
        } else if let found = searched(rows), found.isEmpty {
            nothingFound
        } else {
            let found = searched(rows)
            let index = found.map { ComposerContactIndex($0.map { (id: $0.id, name: $0.name) }) } ?? contactsIndex
            indexed(index) {
                ForEach(found ?? rows ?? []) { row in
                    ComposerContactRowView(row: row) { pick(row) }
                        .equatable()
                        .id(row.id)
                        .modifier(trackedRow(row.id, in: index))
                }
            }
        }
    }

    @ViewBuilder
    private var recentsList: some View {
        switch recents {
        case .gone:
            pickerBlock(kind: .empty,
                        title: String(localized: "composer.contacts.recentsGone", defaultValue: "Ces contacts ne sont plus dans ton carnet", bundle: .main))
        case .unreadable:
            pickerBlock(kind: .error,
                        title: String(localized: "composer.contacts.unreadable", defaultValue: "Le carnet n’a pas pu être lu", bundle: .main))
        case .rows(let shown):
            let query = query
            let found = shown.filter { query.matches([$0.name, $0.detail]) }
            if found.isEmpty, !query.isEmpty {
                nothingFound
            } else {
                indexed(.empty) {
                    ForEach(found) { row in
                        ComposerContactRowView(row: row) { pick(row) }.equatable()
                    }
                }
            }
        case nil:
            Color.clear
        }
    }

    @ViewBuilder
    private var friendsList: some View {
        switch ComposerListPhase.of(count: friends?.count, settled: friendsSettled, confirmed: friendsConfirmed) {
        case .loading:
            ComposerFriendSkeletonRows()
        case .empty:
            pickerBlock(kind: .empty,
                        title: String(localized: "composer.contacts.noFriends", defaultValue: "Aucun ami sur Meeshy pour l’instant", bundle: .main))
        case .unreachable:
            pickerBlock(kind: friendsOffline ? .offline : .error,
                        title: friendsOffline
                            ? String(localized: "composer.contacts.friendsOffline", defaultValue: "Hors ligne : tes amis s’afficheront au retour du réseau", bundle: .main)
                            : String(localized: "composer.contacts.friendsFailed", defaultValue: "Tes amis n’ont pas pu être chargés", bundle: .main))
        case .list:
            let found = narrowedFriends
            let index = found.map { ComposerContactIndex($0.map { (id: $0.id, name: $0.shownName) }) } ?? friendsIndex
            if let found, found.isEmpty, !query.isEmpty {
                nothingFound
            } else {
                indexed(index) {
                    ForEach(found ?? friends ?? [], id: \.id) { friend in
                        friendRow(friend)
                            .id(friend.id)
                            .modifier(trackedRow(friend.id, in: index))
                    }
                }
            }
        }
    }

    private func friendRow(_ friend: FriendRequestUser) -> some View {
        let isDark = colorScheme == .dark
        return LivePresence {
            ComposerFriendRowView(
                name: friend.shownName, username: friend.username, avatarURL: friend.avatar,
                presence: PresenceManager.shared.resolvedState(userId: friend.id, isOnline: friend.isOnline,
                                                               lastActiveAt: friend.lastActiveAt),
                ring: friend.avatarRing, isDark: isDark
            ) { pick(friend) }
            .equatable()
        }
    }

    /// Le carnet réduit à la recherche ; `nil` : rien n'est cherché, la liste et ses repères du chargement servent.
    private func searched(_ rows: [ComposerContactRow]?) -> [ComposerContactRow]? {
        let query = query
        guard !query.isEmpty, let rows else { return nil }
        return rows.filter { query.matches(folded: rowTexts[$0.id] ?? "") }
    }

    /// Les amis du cercle choisi, puis de la recherche ; `nil` : tous.
    private var narrowedFriends: [FriendRequestUser]? {
        let query = query
        let level: RelationLevel? = if case .circle(let chosen) = filter { chosen } else { nil }
        guard level != nil || !query.isEmpty, let friends else { return nil }
        return friends.filter { friend in
            (level == nil || circleLevels.level(for: friend.id) == level)
                && query.matches(folded: friendTexts[friend.id] ?? "")
        }
    }

    /// Le carnet ouvert à l'app, ou mes amis, se lisent encore : une recherche vide n'a pas fini de chercher.
    private var isReadingATab: Bool {
        (searchesPhonebook && rows == nil) || (offersFriends && friends == nil && !friendsSettled)
    }

    /// Rien dans ce filtre : ce qui se trouve ailleurs dans l'onglet se dit, et s'ouvre d'un toucher.
    private var nothingFound: some View {
        let query = query
        let friendsFound = (friends ?? []).count { query.matches(folded: friendTexts[$0.id] ?? "") }
        let contactsFound = (rows ?? []).count { query.matches(folded: rowTexts[$0.id] ?? "") }
        let isEverywhere = filter == .everywhere
        return ComposerPanelNothingFound(
            outcome: .of(isSearching: true, inFilter: 0, isReading: isReadingATab,
                         inTab: isEverywhere ? 0 : friendsFound + contactsFound),
            filterName: filter.label, tint: tint,
            onEverywhere: { panel?.onEverywhere() }, onClear: { panel?.onClearSearch() })
    }

    /// Tous les résultats : mes amis d'abord, puis le carnet s'il est déjà ouvert à l'app.
    @ViewBuilder
    private var everywhereList: some View {
        let friendsFound = narrowedFriends ?? []
        let contactsFound = searched(rows) ?? []
        if friendsFound.isEmpty, contactsFound.isEmpty {
            nothingFound
        } else {
            indexed(.empty) {
                ForEach(friendsFound, id: \.id) { friendRow($0) }
                ForEach(contactsFound) { row in
                    ComposerContactRowView(row: row) { pick(row) }.equatable()
                }
            }
        }
    }

    /// La liste, et sa poignée par lettre à droite quand elle a des repères.
    private func indexed<Content: View>(_ index: ComposerContactIndex,
                                        @ViewBuilder content: () -> Content) -> some View {
        let rows = content()
        let marks = index.marks
        return ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: false) {
                LazyVStack(spacing: MeeshySpacing.xxs) { rows }
                    .padding(.vertical, MeeshySpacing.xs)
                    .padding(.trailing, marks.isEmpty ? 0 : MeeshySpacing.xl)
            }
            .coordinateSpace(name: ComposerContactVisibleTop.space)
            .overlay(alignment: .trailing) {
                if !marks.isEmpty {
                    MeeshyAddPanelScroller(marks: ComposerContactLetters.panelMarks(
                        marks, current: topLetter ?? marks.first?.letter,
                        label: String(localized: "composer.contacts.marks", defaultValue: "Défiler par lettre", bundle: .main)
                    ) { proxy.scrollTo($0, anchor: .top) }, tint: tint)
                    .padding(.vertical, MeeshySpacing.sm)
                }
            }
        }
    }

    private func loadContacts() async {
        guard rows == nil else { return }
        let loaded = await ComposerContactRows.load()
        contactsIndex = ComposerContactIndex(loaded.map { (id: $0.id, name: $0.name) })
        rowTexts = Dictionary(loaded.map { ($0.id, ComposerContactQuery.haystack([$0.name, $0.detail])) }) { first, _ in first }
        rows = loaded
    }

    private func loadFriends() async {
        if friends == nil { show(friends: await ComposerFriendRows.cached()) }
        let refreshed = await ComposerFriendRows.refreshed()
        show(friends: refreshed.rows)
        friendsConfirmed = refreshed.confirmed
        friendsOffline = NetworkMonitor.shared.isOffline
        friendsSettled = true
    }

    private func show(friends served: [FriendRequestUser]) {
        friendsIndex = ComposerContactIndex(served.map { (id: $0.id, name: $0.shownName) })
        friendTexts = Dictionary(served.map { ($0.id, ComposerContactQuery.haystack([$0.shownName, $0.name, $0.username])) }) { first, _ in first }
        friends = served
        reportCircles()
    }

    private func reportCircles() {
        guard let friends else { return }
        panel?.onCircles(ComposerContactsFilter.circles(of: friends.map { circleLevels.level(for: $0.id) }))
    }

    /// Une rangée est « à l'écran depuis le haut » tant que son bas n'a pas passé le haut de la liste ;
    /// la paresse de la pile ne le dit pas (elle garde des rangées déjà sorties), la géométrie si.
    private func trackedRow(_ id: String, in index: ComposerContactIndex) -> ComposerContactRowTracking {
        ComposerContactRowTracking { shown in track(id, in: index, shown: shown) }
    }

    /// La lettre du curseur suit la première rangée visible ; seul un changement de lettre réévalue la page.
    private func track(_ id: String, in index: ComposerContactIndex, shown: Bool) {
        let changed: Bool
        if shown {
            guard let rank = index.rank(of: id) else { return }
            changed = top.appear(id, rank: rank)
        } else {
            changed = top.disappear(id)
        }
        guard changed else { return }
        let letter = friendsIndex.letter(of: top.topId) ?? contactsIndex.letter(of: top.topId)
        if letter != topLetter { topLetter = letter }
    }

    private func pick(_ row: ComposerContactRow) {
        guard gate.begin(row.id) else { return }
        Task {
            defer { gate.finish() }
            guard let contact = await ComposerContactRows.card(id: row.id) else { return }
            onSelect(contact)
            ComposerRecentsUsage.current?.record(contactId: row.id)
        }
    }

    private func pick(_ friend: FriendRequestUser) {
        guard gate.begin(friend.id) else { return }
        defer { gate.finish() }
        guard let card = ComposerFriendCard.contact(for: friend) else { return }
        onSelect(card)
        ComposerRecentsUsage.current?.record(.contacts)
    }

    private func requestAccess() async {
        let granted = await ContactSyncService.requestContactsPermission(store: CNContactStore())
        access = granted ? .granted : ComposerContactsAccess(status: CNContactStore.authorizationStatus(for: .contacts))
    }

    /// Accès refusé : les Réglages le rendent ; le sélecteur du système, lui, n'en demande aucun.
    private var refusedBlock: some View {
        ScrollView(.vertical, showsIndicators: false) {
            MeeshyStateBlock(
                kind: .denied,
                title: String(localized: "composer.contacts.refused", defaultValue: "L’accès aux contacts est refusé", bundle: .main),
                primary: MeeshyStateBlockAction(
                    title: String(localized: "location.ask.openSettings", defaultValue: "Ouvrir les Réglages", bundle: .main),
                    systemImage: "gear") {
                        guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
                        UIApplication.shared.open(url)
                    },
                secondary: MeeshyStateBlockAction(
                    title: String(localized: "composer.drawer.door.contact", defaultValue: "Choisir un contact", bundle: .main),
                    systemImage: "person.crop.circle", perform: onSystemPicker),
                art: .none, tint: tint, announces: false, systemImage: "person.crop.circle")
                .padding(.vertical, MeeshySpacing.lg)
        }
    }

    private func pickerBlock(kind: MeeshyStateBlockKind, title: String) -> some View {
        block(kind: kind, title: title,
              verb: String(localized: "composer.drawer.door.contact", defaultValue: "Choisir un contact", bundle: .main),
              action: onSystemPicker)
    }

    private func block(kind: MeeshyStateBlockKind, title: String, verb: String, action: @escaping () -> Void) -> some View {
        ScrollView(.vertical, showsIndicators: false) {
            MeeshyStateBlock(kind: kind, title: title,
                             primary: MeeshyStateBlockAction(title: verb, systemImage: "person.crop.circle", perform: action),
                             art: .none, tint: tint, announces: false, systemImage: "person.crop.circle")
                .padding(.vertical, MeeshySpacing.lg)
        }
    }
}

/// Un ami : son avatar (contour équipé, présence servie), le nom sous lequel le lecteur le voit, son pseudo.
/// Des valeurs primitives et `Equatable` : la cellule ne se réévalue pas avec la barre.
private struct ComposerFriendRowView: View, Equatable {
    let name: String
    let username: String
    let avatarURL: String?
    let presence: PresenceState
    let ring: ServedProfileDecorItem?
    let isDark: Bool
    let onTap: () -> Void

    static func == (lhs: ComposerFriendRowView, rhs: ComposerFriendRowView) -> Bool {
        lhs.name == rhs.name && lhs.username == rhs.username && lhs.avatarURL == rhs.avatarURL
            && lhs.presence == rhs.presence && lhs.ring == rhs.ring && lhs.isDark == rhs.isDark
    }

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: MeeshySpacing.md) {
                MeeshyAvatar(name: name, context: .userListItem,
                             accentColor: DynamicColorGenerator.colorForName(name),
                             avatarURL: avatarURL, presenceState: presence, ring: ring, isDark: isDark)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(name)
                        .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                    Text("@\(username)")
                        .font(MeeshyFont.relative(MeeshyFont.smallSize))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.vertical, MeeshySpacing.sm)
            .frame(minHeight: 56)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityHint(String(localized: "composer.panel.attachHint", defaultValue: "Le joint au message", bundle: .main))
    }
}

/// Le squelette de la liste des amis : seulement quand aucun ami n'est en cache et qu'une lecture est en cours.
private struct ComposerFriendSkeletonRows: View {
    var body: some View {
        VStack(spacing: MeeshySpacing.xxs) {
            ForEach(0..<6, id: \.self) { _ in
                HStack(spacing: MeeshySpacing.md) {
                    MeeshySkeleton(shape: .circle(diameter: 44))
                    VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                        MeeshySkeleton(shape: .line(widthRatio: 0.5))
                        MeeshySkeleton(shape: .line(widthRatio: 0.3))
                    }
                }
                .padding(.horizontal, MeeshySpacing.lg)
                .padding(.vertical, MeeshySpacing.sm)
                .frame(minHeight: 56)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, MeeshySpacing.xs)
        .accessibilityElement()
        .accessibilityLabel(String(localized: "composer.contacts.friendsLoading", defaultValue: "Chargement de tes amis", bundle: .main))
    }
}

private struct ComposerContactRowView: View, Equatable {
    let row: ComposerContactRow
    let onTap: () -> Void

    static func == (lhs: ComposerContactRowView, rhs: ComposerContactRowView) -> Bool { lhs.row == rhs.row }

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: MeeshySpacing.md) {
                MeeshyAvatar(name: row.name, context: .userListItem, accentColor: DynamicColorGenerator.colorForName(row.name), avatarURL: nil)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.name)
                        .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                    if let detail = row.detail {
                        Text(detail)
                            .font(MeeshyFont.relative(MeeshyFont.smallSize))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.vertical, MeeshySpacing.sm)
            .frame(minHeight: 56)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityHint(String(localized: "composer.panel.attachHint", defaultValue: "Le joint au message", bundle: .main))
    }
}

/// Rapporte si la rangée atteint encore la liste par le haut, seulement quand cela change.
private struct ComposerContactRowTracking: ViewModifier {
    let report: (Bool) -> Void

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: Bool.self) { proxy in
                ComposerContactVisibleTop.reachesList(rowMaxY: proxy.frame(in: .named(ComposerContactVisibleTop.space)).maxY)
            } action: { report($0) }
            .onDisappear { report(false) }
    }
}
