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
    @State private var access = ComposerContactsAccess(status: CNContactStore.authorizationStatus(for: .contacts))
    @State private var rows: [ComposerContactRow]?
    @State private var recentRows: [ComposerContactRow]?
    @State private var friends: [FriendRequestUser]?
    @State private var gate = ComposerContactPickGate()

    private var filter: ComposerContactsFilter { panel?.filter ?? .contacts }

    var body: some View {
        switch filter {
        case .friends:
            friendsList.task { await loadFriends() }
        case .recents, .contacts:
            phonebook
        }
    }

    @ViewBuilder
    private var phonebook: some View {
        switch access {
        case .ask:
            block(kind: .empty,
                  title: String(localized: "composer.contacts.ask", defaultValue: "Partager un contact de votre carnet", bundle: .main),
                  verb: String(localized: "composer.contacts.allow", defaultValue: "Autoriser l’accès aux contacts", bundle: .main)) {
                Task { await requestAccess() }
            }
        case .refused:
            pickerBlock(kind: .denied,
                        title: String(localized: "composer.contacts.refused", defaultValue: "L’accès aux contacts est refusé", bundle: .main))
        case .granted where filter == .recents:
            recentsList.task(id: panel?.recentIds) {
                recentRows = await ComposerContactRows.rows(ids: panel?.recentIds ?? []) ?? []
            }
        case .granted:
            contactsList.task { if rows == nil { rows = await ComposerContactRows.load() } }
        }
    }

    @ViewBuilder
    private var contactsList: some View {
        if let rows, rows.isEmpty {
            pickerBlock(kind: .empty,
                        title: String(localized: "composer.contacts.empty", defaultValue: "Aucun contact dans le carnet", bundle: .main))
        } else {
            let shown = rows ?? []
            indexed(ComposerContactLetters.marks(for: shown.map { (id: $0.id, name: $0.name) })) {
                ForEach(shown) { row in
                    ComposerContactRowView(row: row) { pick(row) }.id(row.id)
                }
            }
        }
    }

    @ViewBuilder
    private var recentsList: some View {
        if let recentRows, recentRows.isEmpty {
            pickerBlock(kind: .empty,
                        title: String(localized: "composer.contacts.empty", defaultValue: "Aucun contact dans le carnet", bundle: .main))
        } else {
            let shown = recentRows ?? []
            indexed([]) {
                ForEach(shown) { row in
                    ComposerContactRowView(row: row) { pick(row) }
                }
            }
        }
    }

    @ViewBuilder
    private var friendsList: some View {
        if let friends, friends.isEmpty {
            pickerBlock(kind: .empty,
                        title: String(localized: "composer.contacts.noFriends", defaultValue: "Aucun ami sur Meeshy pour l’instant", bundle: .main))
        } else {
            let shown = friends ?? []
            let isDark = colorScheme == .dark
            indexed(ComposerContactLetters.marks(for: shown.map { (id: $0.id, name: $0.shownName) })) {
                ForEach(shown, id: \.id) { friend in
                    ComposerFriendRowView(friend: friend, isDark: isDark) { pick(friend) }.id(friend.id)
                }
            }
        }
    }

    /// La liste, et sa poignée par lettre à droite quand elle a des repères.
    private func indexed<Content: View>(_ marks: [ComposerContactLetters.Mark],
                                        @ViewBuilder content: () -> Content) -> some View {
        let rows = content()
        return ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: false) {
                LazyVStack(spacing: MeeshySpacing.xxs) { rows }
                    .padding(.vertical, MeeshySpacing.xs)
                    .padding(.trailing, marks.isEmpty ? 0 : MeeshySpacing.xl)
            }
            .overlay(alignment: .trailing) {
                if !marks.isEmpty {
                    MeeshyAddPanelScroller(marks: ComposerContactLetters.panelMarks(
                        marks, label: String(localized: "composer.contacts.marks", defaultValue: "Défiler par lettre", bundle: .main)
                    ) { proxy.scrollTo($0, anchor: .top) }, tint: tint)
                    .padding(.vertical, MeeshySpacing.sm)
                }
            }
        }
    }

    private func loadFriends() async {
        if friends == nil { friends = await ComposerFriendRows.cached() }
        friends = await ComposerFriendRows.refreshed()
    }

    private func pick(_ row: ComposerContactRow) {
        guard gate.begin(row.id) else { return }
        Task {
            defer { gate.finish() }
            guard let contact = await ComposerContactRows.card(id: row.id) else { return }
            HapticFeedback.light()
            onSelect(contact)
            ComposerRecentsUsage.current?.record(contactId: row.id)
        }
    }

    private func pick(_ friend: FriendRequestUser) {
        guard gate.begin(friend.id) else { return }
        defer { gate.finish() }
        guard let card = ComposerFriendCard.contact(for: friend) else { return }
        HapticFeedback.light()
        onSelect(card)
        ComposerRecentsUsage.current?.record(.contacts)
    }

    private func requestAccess() async {
        let granted = await ContactSyncService.requestContactsPermission(store: CNContactStore())
        access = granted ? .granted : ComposerContactsAccess(status: CNContactStore.authorizationStatus(for: .contacts))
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
private struct ComposerFriendRowView: View {
    let friend: FriendRequestUser
    let isDark: Bool
    let onTap: () -> Void

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: MeeshySpacing.md) {
                LivePresence {
                    MeeshyAvatar(name: friend.shownName, context: .userListItem,
                                 accentColor: DynamicColorGenerator.colorForName(friend.shownName),
                                 avatarURL: friend.avatar,
                                 presenceState: PresenceManager.shared.resolvedState(userId: friend.id, isOnline: friend.isOnline,
                                                                                     lastActiveAt: friend.lastActiveAt),
                                 ring: friend.avatarRing, isDark: isDark)
                }
                .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(friend.shownName)
                        .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                    Text("@\(friend.username)")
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
        .accessibilityHint(String(localized: "composer.contacts.friendHint", defaultValue: "Joint sa carte Meeshy", bundle: .main))
    }
}

private struct ComposerContactRowView: View {
    let row: ComposerContactRow
    let onTap: () -> Void

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: MeeshySpacing.md) {
                MeeshyAvatar(name: row.name, context: .userListItem, accentColor: DynamicColorGenerator.colorForName(row.name))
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
        .accessibilityHint(String(localized: "composer.contacts.rowHint", defaultValue: "Joint la carte de ce contact", bundle: .main))
    }
}
