import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

// MARK: - L'écran « Mes amis »

/// « Mes amis » (V2 de la planche `docs/product/vues-complexes-vue-finale.md`), servi par
/// `Route.contacts(.contacts)` pour les liens existants (#21587) — la vue Amis porte désormais ses amis
/// dans sa section « Amis ». Les filleuls passent par le menu « Plus d'options ».
struct MyFriendsScreen: View {
    private var theme: ThemeManager { ThemeManager.shared }
    @Environment(\.routerCommands) private var router
    @State private var scrollRelay = ScrollOffsetRelay()
    @State private var showsAffiliates = false
    @StateObject private var contactsListVM = ContactsListViewModel()
    @StateObject private var phonebookVM = PhonebookViewModel()

    var body: some View {
        VStack(spacing: 0) {
            ScrollOffsetReader(relay: scrollRelay) { offset in
                CollapsibleHeader(
                    title: PeopleTab.contacts.title,
                    scrollOffset: offset,
                    onBack: { router.pop() },
                    titleColor: theme.textPrimary,
                    backArrowColor: MeeshyColors.indigo500,
                    backgroundColor: theme.backgroundPrimary,
                    trailing: { moreMenu }
                )
            }
            ContactsListTab(
                viewModel: contactsListVM,
                phonebookViewModel: phonebookVM,
                onScrollOffsetChange: { scrollRelay.offset = $0 }
            )
        }
        .background(theme.backgroundPrimary.ignoresSafeArea())
        .navigationBarHidden(true)
        .sheet(isPresented: $showsAffiliates) {
            MyAffiliatesSheet()
        }
    }

    private var moreMenu: some View {
        Menu {
            Button {
                showsAffiliates = true
            } label: {
                Label(String(localized: "contacts.list.filter.affiliates", defaultValue: "Filleuls", bundle: .main), systemImage: "person.badge.shield.checkmark")
            }
            .accessibilityIdentifier("contacts.more.affiliates")
        } label: {
            MeeshyGlassButtonFace(systemImage: "ellipsis", size: .s40, glyphTint: MeeshyColors.indigo500)
        }
        .accessibilityLabel(String(localized: "friends.toolbar.more", defaultValue: "Plus d'options", bundle: .main))
        .accessibilityIdentifier("contacts.more")
    }
}

/// Les filleuls, en feuille : « Lui écrire » la referme avant d'ouvrir la conversation.
private struct MyAffiliatesSheet: View {
    @StateObject private var viewModel = AffiliatesViewModel()
    @Environment(\.dismiss) private var dismiss
    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        NavigationStack {
            AffiliatesListView(viewModel: viewModel, onLeave: { dismiss() })
                .background(theme.backgroundPrimary.ignoresSafeArea())
                .navigationTitle(String(localized: "contacts.list.filter.affiliates", defaultValue: "Filleuls", bundle: .main))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(String(localized: "common.close", defaultValue: "Fermer", bundle: .main)) { dismiss() }
                    }
                }
        }
        // La feuille recouvre les disques flottants : ses listes ne réservent rien (#22115).
        .coversFloatingDiscs()
    }
}

// MARK: - La liste « Mes amis »

/// UNE liste en trois sections, dans l'ordre : « Sur Meeshy » (mes amis), « Carnet sur Meeshy »,
/// « À inviter ». La recherche est en tête, le rail de sections dessous (planche, lois 1 à 15).
///
/// - Une section vide ne se dessine pas, et n'a pas de puce.
/// - À partir de deux caractères, la recherche porte sur toute la vue : le rail sort, chaque section ne
///   garde que ce qui répond. Effacer la recherche rend la puce qui était active.
/// - Le carnet se synchronise depuis le bouton Carnet de la vue Amis ; ici, il se lit.
/// - Chaque ami porte ses deux gestes (`FriendReachButtons`) : écrire, et la caméra.
struct ContactsListTab: View {
    @ObservedObject var viewModel: ContactsListViewModel
    /// Le carnet synchronisé : ses contacts sur Meeshy et ceux à inviter.
    @ObservedObject var phonebookViewModel: PhonebookViewModel
    var onScrollOffsetChange: (CGFloat) -> Void = { _ in }
    @Environment(\.routerCommands) private var router
    @EnvironmentObject private var statusViewModel: StatusViewModel
    @Environment(\.colorScheme) private var colorScheme
    @State private var renameTarget: FriendRequestUser?
    @State private var renameText = ""
    @State private var invitationTarget: PhonebookInvitation?
    /// La puce gardée : « Tout » à chaque ouverture, gardée au retour d'un profil ou d'une conversation.
    @State private var railSelection: MeeshySectionRailItem<MyFriendsSection> = .all

    var body: some View {
        let sections = MyFriendsSections.resolve(
            friends: viewModel.friends,
            phonebook: phonebookViewModel.contacts,
            query: viewModel.searchQuery
        )
        let isSearching = MyFriendsSections.isSearching(viewModel.searchQuery)
        let rail = MeeshySectionRail(filled: sections.filled, requested: railSelection, isSearching: isSearching)
        VStack(spacing: 0) {
            searchField
            if rail.showsRail {
                ContactsSectionRail(
                    rail: rail,
                    label: String(localized: "contacts.rail.label", defaultValue: "Sections de mes amis", bundle: .main),
                    identifier: "contacts.rail",
                    title: { $0.title },
                    count: { sections.count(of: $0) },
                    key: { $0.rawValue },
                    onSelect: { railSelection = $0 }
                )
            }
            content(sections, rail: rail)
        }
        .task { await viewModel.loadFriends() }
        .task { await phonebookViewModel.load() }
        .adaptiveOnChange(of: RailInputs(filled: sections.filled, isSearching: isSearching)) { _, inputs in
            railSelection = MeeshySectionRail<MyFriendsSection>.kept(requested: railSelection, filled: inputs.filled, isSearching: inputs.isSearching)
        }
        .sheet(item: $invitationTarget) { invitation in
            SMSComposerView(recipients: [invitation.phoneNumber], body: invitation.message)
        }
        .modifier(FriendRenameAlert(target: $renameTarget, text: $renameText) { friend, name in
            Task { await rename(friend, to: name) }
        })
    }

    /// Ce dont dépend la puce gardée : les sections non vides et la recherche.
    private struct RailInputs: Equatable {
        let filled: [MyFriendsSection]
        let isSearching: Bool
    }

    private func rename(_ friend: FriendRequestUser, to name: String) async {
        guard await !viewModel.renameFriend(userId: friend.id, to: name) else { return }
        FeedbackToastManager.shared.showError(String(localized: "contacts.list.rename.error", defaultValue: "Impossible de renommer ce contact", bundle: .main))
    }

    private func beginRename(_ friend: FriendRequestUser) {
        renameText = friend.shownName
        renameTarget = friend
    }

    private var searchField: some View {
        ContactsSearchField(
            placeholder: String(localized: "contacts.list.search-placeholder", defaultValue: "Rechercher un contact", bundle: .main),
            query: $viewModel.searchQuery
        )
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.xs)
        .padding(.bottom, MeeshySpacing.xs)
        .accessibilityIdentifier("contacts.search")
    }

    // MARK: - Content

    @ViewBuilder
    private func content(_ sections: MyFriendsSections, rail: MeeshySectionRail<MyFriendsSection>) -> some View {
        if viewModel.loadState == .loading && viewModel.friends.isEmpty && sections.isEmpty {
            ContactsSkeletonList()
        } else if sections.isEmpty {
            emptyState
        } else {
            ScrollView(.vertical, showsIndicators: false) {
                ContactsScrollSentinel()
                LazyVStack(alignment: .leading, spacing: 0) {
                    if rail.shows(.onMeeshy) {
                        header(.onMeeshy, count: sections.count(of: .onMeeshy))
                        friendRows(sections.friends)
                    }
                    if rail.shows(.phonebookOnMeeshy) {
                        header(.phonebookOnMeeshy, count: sections.count(of: .phonebookOnMeeshy))
                        phonebookRows(sections.phonebookOnMeeshy)
                    }
                    if rail.shows(.toInvite) {
                        header(.toInvite, count: sections.count(of: .toInvite))
                        phonebookRows(sections.toInvite)
                    }
                }
                .padding(.top, MeeshySpacing.xs)
                .padding(.bottom, MeeshySpacing.xl)
            }
            .reportsContactsScroll(active: true, onChange: onScrollOffsetChange)
            .scrollDismissesKeyboard(.interactively)
            .refreshable { await refresh() }
        }
    }

    private func refresh() async {
        async let friends: Void = viewModel.loadFriends(forceNetwork: true)
        async let phonebook: Void = phonebookViewModel.load(forceNetwork: true)
        _ = await (friends, phonebook)
    }

    private func header(_ section: MyFriendsSection, count: Int) -> some View {
        MeeshySectionHeader(title: section.title, count: count)
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.top, MeeshySpacing.md)
            .padding(.bottom, MeeshySpacing.xs)
            .accessibilityIdentifier("contacts.section.\(section.rawValue)")
    }

    private func friendRows(_ friends: [FriendRequestUser]) -> some View {
        ForEach(friends, id: \.id) { friend in
            LivePresence { FriendRow(
                user: friend,
                moodEmoji: statusViewModel.statusForUser(userId: friend.id)?.moodEmoji,
                presence: PresenceManager.shared.resolvedState(userId: friend.id, isOnline: friend.isOnline, lastActiveAt: friend.lastActiveAt),
                isDark: colorScheme == .dark,
                onOpen: { router.openProfileSheet(ProfileSheetUser(username: friend.username)) },
                onRename: { beginRename(friend) },
                onMoodTap: statusViewModel.moodTapHandler(for: friend.id),
                onReach: { reach(friend, opening: $0) }
            )
            .equatable() }
            .countsImpression(of: statusViewModel.statusForUser(userId: friend.id)?.id) {
                statusViewModel.trackImpression($0)
            }
        }
    }

    /// Les lignes du carnet : « Lui écrire » pour un compte Meeshy, « Inviter » par SMS sinon.
    private func phonebookRows(_ contacts: [DirectoryContact]) -> some View {
        ForEach(contacts) { contact in
            LivePresence { DirectoryPersonRow(
                name: contact.resolvedName,
                subtitle: contact.subtitle,
                avatarURL: contact.matchedUser?.avatar,
                presence: contact.matchedUser.map { PresenceManager.shared.resolvedState(userId: $0.id, isOnline: $0.isOnline, lastActiveAt: $0.lastActiveAt) },
                ring: contact.matchedUser?.avatarRing,
                action: contact.isOnMeeshy ? .write : .invite,
                accessibilityDetail: contact.isOnMeeshy
                    ? String(localized: "contacts.phonebook.on-meeshy", defaultValue: "sur Meeshy", bundle: .main)
                    : String(localized: "contacts.phonebook.not-on-meeshy", defaultValue: "pas encore sur Meeshy", bundle: .main),
                isDark: colorScheme == .dark,
                onAction: { contact.isOnMeeshy ? write(to: contact) : invite(contact) }
            )
            .equatable() }
        }
    }

    private func write(to contact: DirectoryContact) {
        Task {
            guard let conversation = await phonebookViewModel.startConversation(with: contact) else { return }
            HapticFeedback.success()
            router.navigateToConversation(conversation)
        }
    }

    /// Écrire à un ami, ou lui envoyer une photo : la conversation directe s'ouvre (ou se crée), puis la
    /// porte demandée de son composeur.
    private func reach(_ friend: FriendRequestUser, opening door: ConversationComposerDoor?) {
        Task {
            guard let conversation = await phonebookViewModel.startConversation(withUserId: friend.id) else { return }
            HapticFeedback.success()
            router.navigateToConversation(conversation, opening: door)
        }
    }

    private func invite(_ contact: DirectoryContact) {
        // Les mêmes gardes et le même texte que le carnet : le SMS porte le lien de parrainage.
        guard let draft = PhonebookInvitation.prepare(for: contact) else { return }
        Task {
            let message = await phonebookViewModel.invitationMessage(for: contact)
            invitationTarget = PhonebookInvitation(phoneNumber: draft.phoneNumber, message: message)
        }
    }

    // MARK: - Empty State

    private var emptyState: some View {
        EmptyStateView(
            icon: "person.2.slash",
            title: viewModel.searchQuery.isEmpty
                ? String(localized: "contacts.list.empty", defaultValue: "Aucun contact", bundle: .main)
                : String(localized: "contacts.list.no-results", defaultValue: "Aucun résultat", bundle: .main),
            subtitle: ""
        )
    }
}

// MARK: - La ligne d'un ami

/// La ligne d'un ami — dans « Mes amis » et dans la section Amis de la vue Amis. Toucher l'identité ouvre
/// le profil ; à droite, les deux gestes de `FriendReachButtons`. « Renommer » (menu contextuel) n'est
/// offert que si l'hôte le sait faire.
///
/// Cellule feuille : `==` sur ses seules entrées de VALEUR (closures exclues) — une ligne ne se réévalue
/// que si la personne, son humeur, sa présence ou le thème change, plus à chaque publication de
/// `StatusViewModel`.
struct FriendRow: View, Equatable {
    let user: FriendRequestUser
    let moodEmoji: String?
    let presence: PresenceState
    let isDark: Bool
    let onOpen: () -> Void
    var onRename: (() -> Void)?
    let onMoodTap: ((CGPoint) -> Void)?
    /// Écrire (`nil`), ou ouvrir la caméra ou le plateau des pièces jointes de la conversation.
    let onReach: (ConversationComposerDoor?) -> Void

    private var theme: ThemeManager { ThemeManager.shared }

    static func == (lhs: FriendRow, rhs: FriendRow) -> Bool {
        lhs.user == rhs.user && lhs.moodEmoji == rhs.moodEmoji
            && lhs.presence == rhs.presence && lhs.isDark == rhs.isDark
    }

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            identity
            FriendReachButtons(userId: user.id, name: user.shownName, onReach: onReach)
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .padding(.vertical, MeeshySpacing.md)
        .accessibilityElement(children: .contain)
    }

    private var identity: some View {
        let name = user.shownName
        let color = DynamicColorGenerator.colorForName(name)
        return Button(action: onOpen) {
            HStack(spacing: MeeshySpacing.mdPlus) {
                MeeshyAvatar(
                    name: name,
                    context: .userListItem,
                    accentColor: color,
                    avatarURL: user.avatar,
                    moodEmoji: moodEmoji,
                    presenceState: presence,
                    ring: user.avatarRing,
                    circleUserId: user.id,
                    onMoodTap: onMoodTap
                )

                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    Text(name)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(theme.textPrimary)
                        .lineLimit(1)

                    Text("@\(user.username)")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(theme.textMuted)

                    if presence == .online {
                        Text(String(localized: "contacts.list.online", defaultValue: "En ligne", bundle: .main))
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(MeeshyColors.success)
                    } else if let lastActive = user.lastActiveAt {
                        Text(String(format: String(localized: "contacts.list.last-seen", defaultValue: "Vu %@", bundle: .main), lastActive.relativeTimeString.lowercased()))
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(theme.textMuted)
                    }
                }

                Spacer(minLength: MeeshySpacing.xs)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .modifier(FriendRenameMenu(onRename: onRename))
        .accessibilityElement(children: .combine)
        .accessibilityLabel(contactRowAccessibilityLabel(user, presence: presence))
    }

    private func contactRowAccessibilityLabel(_ user: FriendRequestUser, presence: PresenceState) -> String {
        var parts = [user.shownName, "@\(user.username)"]
        if presence == .online {
            parts.append(String(localized: "contacts.list.online.lower", defaultValue: "en ligne", bundle: .main))
        } else if let lastActive = user.lastActiveAt {
            parts.append(String(format: String(localized: "contacts.list.last-seen", defaultValue: "Vu %@", bundle: .main), lastActive.relativeTimeString.lowercased()))
        } else {
            parts.append(String(localized: "contacts.list.offline.lower", defaultValue: "hors ligne", bundle: .main))
        }
        return parts.joined(separator: ", ")
    }
}

/// « Renommer », au menu contextuel de la ligne, quand l'hôte le sait faire.
private struct FriendRenameMenu: ViewModifier {
    let onRename: (() -> Void)?

    @ViewBuilder
    func body(content: Content) -> some View {
        if let onRename {
            content.contextMenu {
                Button(action: onRename) {
                    Label(String(localized: "contacts.list.rename", defaultValue: "Renommer", bundle: .main), systemImage: "pencil")
                }
            }
        } else {
            content
        }
    }
}

// MARK: - Écrire à un ami, lui envoyer une photo

/// Les deux gestes d'une ligne d'ami, sans texte visible. Chacun ouvre (ou crée) la conversation directe :
/// - le message, pour écrire ;
/// - la caméra : un toucher la lance pour prendre et envoyer une photo, un appui long ouvre le plateau des
///   pièces jointes du composeur. VoiceOver offre l'appui long comme action « Joindre un fichier ».
struct FriendReachButtons: View {
    private static let attachPress: Double = 0.4

    let userId: String
    let name: String
    let onReach: (ConversationComposerDoor?) -> Void

    var body: some View {
        HStack(spacing: MeeshySpacing.xs) {
            Button { onReach(nil) } label: { glyph("bubble.left.fill") }
                .buttonStyle(.plain)
                .accessibilityLabel(String(localized: "friends.row.write.a11y", defaultValue: "Écrire à \(name)", bundle: .main))
                .accessibilityIdentifier("friends.row.write.\(userId)")
            camera
        }
    }

    private var camera: some View {
        glyph("camera.fill")
            .onTapGesture { onReach(.camera) }
            .onLongPressGesture(minimumDuration: Self.attachPress) {
                HapticFeedback.light()
                onReach(.attachments)
            }
            .accessibilityElement()
            .accessibilityLabel(Text(String(localized: "friends.row.photo.a11y", defaultValue: "Envoyer une photo à \(name)", bundle: .main)))
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { onReach(.camera) }
            .accessibilityAction(named: Text(String(localized: "friends.row.attach.a11y", defaultValue: "Joindre un fichier", bundle: .main))) {
                onReach(.attachments)
            }
            .accessibilityIdentifier("friends.row.camera.\(userId)")
    }

    private func glyph(_ systemImage: String) -> some View {
        Image(systemName: systemImage)
            .font(.caption.weight(.bold))
            .foregroundStyle(MeeshyColors.indigo500)
            .frame(width: MeeshyControlSize.small, height: MeeshyControlSize.small)
            .background(Circle().fill(MeeshyColors.indigo500.opacity(MeeshyOpacity.light)))
            .meeshyTapTarget()
    }
}

// MARK: - Renommer un ami

/// L'alerte « Renommer » d'un ami (#21418) : le champ part du nom affiché ; valider un texte le
/// change, valider un champ vide rend à la personne son nom de profil.
private struct FriendRenameAlert: ViewModifier {
    @Binding var target: FriendRequestUser?
    @Binding var text: String
    let onSubmit: (FriendRequestUser, String) -> Void

    func body(content: Content) -> some View {
        content.alert(
            String(localized: "contacts.list.rename.title", defaultValue: "Renommer ce contact", bundle: .main),
            isPresented: Binding(
                get: { target != nil },
                set: { if !$0 { target = nil } }
            ),
            presenting: target
        ) { friend in
            TextField(friend.name, text: $text)
            Button(String(localized: "common.save", defaultValue: "Enregistrer", bundle: .main)) {
                onSubmit(friend, text)
            }
            Button(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main), role: .cancel) {}
        } message: { _ in
            Text(String(localized: "contacts.list.rename.message", defaultValue: "Toi seul le vois. Laisse vide pour afficher le nom de profil.", bundle: .main))
        }
    }
}
