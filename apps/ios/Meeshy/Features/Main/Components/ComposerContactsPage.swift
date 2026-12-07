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
        let name = [contact.givenName, contact.familyName].filter { !$0.isEmpty }.joined(separator: " ")
        let phone = contact.isKeyAvailable(CNContactPhoneNumbersKey) ? contact.phoneNumbers.first?.value.stringValue : nil
        let mail = contact.isKeyAvailable(CNContactEmailAddressesKey) ? contact.emailAddresses.first.map { $0.value as String } : nil
        self.init(id: contact.identifier, name: name, detail: phone ?? mail)
    }
}

nonisolated enum ComposerContactRows {
    /// Une fiche sans nom ne se reconnaît pas dans une liste : elle reste au sélecteur du système.
    static func served(_ rows: [ComposerContactRow]) -> [ComposerContactRow] {
        rows.filter { !$0.name.isEmpty }
            .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    static var listKeys: [CNKeyDescriptor] {
        [CNContactGivenNameKey, CNContactFamilyNameKey, CNContactPhoneNumbersKey, CNContactEmailAddressesKey] as [CNKeyDescriptor]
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

    /// La fiche entière, pour la carte vCard qui part.
    @concurrent
    static func card(id: String) async -> CNContact? {
        let keys = [CNContactVCardSerialization.descriptorForRequiredKeys()]
        return try? CNContactStore().unifiedContact(withIdentifier: id, keysToFetch: keys)
    }
}

/// **L'onglet Contact, en ligne** (#22694) : la liste du carnet, un toucher
/// joint la carte. Sans accès, le sélecteur du système reste à un geste.
struct ComposerContactsPage: View {
    let tint: Color
    let onSelect: (CNContact) -> Void
    let onSystemPicker: () -> Void

    @State private var access = ComposerContactsAccess(status: CNContactStore.authorizationStatus(for: .contacts))
    @State private var rows: [ComposerContactRow]?

    var body: some View {
        switch access {
        case .ask:
            block(kind: .empty,
                  title: String(localized: "composer.contacts.ask", defaultValue: "Partager un contact de votre carnet", bundle: .main),
                  verb: String(localized: "composer.contacts.allow", defaultValue: "Autoriser l’accès aux contacts", bundle: .main)) {
                Task { await requestAccess() }
            }
        case .refused:
            block(kind: .denied,
                  title: String(localized: "composer.contacts.refused", defaultValue: "L’accès aux contacts est refusé", bundle: .main),
                  verb: String(localized: "composer.drawer.door.contact", defaultValue: "Choisir un contact", bundle: .main),
                  action: onSystemPicker)
        case .granted:
            list.task { if rows == nil { rows = await ComposerContactRows.load() } }
        }
    }

    @ViewBuilder
    private var list: some View {
        if let rows, rows.isEmpty {
            block(kind: .empty,
                  title: String(localized: "composer.contacts.empty", defaultValue: "Aucun contact dans le carnet", bundle: .main),
                  verb: String(localized: "composer.drawer.door.contact", defaultValue: "Choisir un contact", bundle: .main),
                  action: onSystemPicker)
        } else {
            ScrollView(.vertical) {
                LazyVStack(spacing: 0) {
                    ForEach(rows ?? []) { row in
                        ComposerContactRowView(row: row) { pick(row) }
                    }
                }
                .padding(.vertical, MeeshySpacing.xs)
            }
        }
    }

    private func pick(_ row: ComposerContactRow) {
        Task {
            guard let contact = await ComposerContactRows.card(id: row.id) else { return }
            HapticFeedback.light()
            onSelect(contact)
        }
    }

    private func requestAccess() async {
        let granted = await ContactSyncService.requestContactsPermission(store: CNContactStore())
        access = granted ? .granted : ComposerContactsAccess(status: CNContactStore.authorizationStatus(for: .contacts))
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
