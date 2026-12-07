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
/// - Chaque ami porte ses deux gestes (`FriendReachButtons`) : écrire, et envoyer une photo ou un fichier.
/// - « Classer », première puce du rail, range mes amis (vue Amis v3, L1) : le tri gardé sur l'appareil est celui de
///   la vue Amis. Sous le tri par cercle, chaque niveau a son en-tête quand « Sur Meeshy » est seule à l'écran.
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
    /// La conversation directe de chaque ami, lue une fois dans le cache : sa flamme, sans requête par ligne.
    @StateObject private var flames = FriendFlameDirectory()
    /// Le tri de mes amis, tel que gardé sur l'appareil (L3) ; `nil` : rien de gardé, l'alphabet.
    @State private var storedOrder: FriendsOrderChoice? = FriendsOrderDefaultsStore.shared.stored()
    /// Mon cercle avec chaque ami, tel que servi : le tri par cercle et ses en-têtes.
    @Environment(\.avatarCircleLevels) private var circleLevels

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
            // La présence se lit en rangeant (le tri par activité) : le rail et la liste la suivent en direct.
            LivePresence { rails(sections, rail: rail) }
            LivePresence { content(sections, rail: rail) }
        }
        .task { await viewModel.loadFriends() }
        .task { await phonebookViewModel.load() }
        .task { await flames.load() }
        // Le tri se garde sur l'appareil : au retour de la vue Amis, celui choisi là-bas range ici aussi.
        .onAppear { storedOrder = FriendsOrderDefaultsStore.shared.stored() }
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
        await FriendRename.apply(friend, to: name, in: viewModel)
    }

    private func beginRename(_ friend: FriendRequestUser) {
        renameText = friend.shownName
        renameTarget = friend
    }

    /// Mes amis rangés (L1–L4) : le tri gardé, ce que l'écran sait de chacun. L'en-tête de chaque cercle ne se pose que
    /// lorsque « Sur Meeshy » est seule à l'écran ; pendant une recherche, rien ne se range. L'appelant est sous
    /// `LivePresence` : la présence lue ici suit le direct.
    private func arrangement(_ sections: MyFriendsSections, rail: MeeshySectionRail<MyFriendsSection>) -> FriendsArrangement {
        let isSearching = MyFriendsSections.isSearching(viewModel.searchQuery)
        return FriendsArrangement.make(
            friends: sections.friends,
            stored: storedOrder,
            alone: !isSearching && rail.visibleSections == [.onMeeshy],
            filters: false,
            isSearching: isSearching,
            facts: { FriendsKnownFacts.of($0, flames: flames, circles: circleLevels) }
        )
    }

    /// Le rail : « Classer » en première puce (L1), puis les sections.
    @ViewBuilder
    private func rails(_ sections: MyFriendsSections, rail: MeeshySectionRail<MyFriendsSection>) -> some View {
        let showsOrder = FriendsArrangement.showsOrder(
            friends: sections.friends.count, isSearching: MyFriendsSections.isSearching(viewModel.searchQuery)
        )
        if showsOrder || rail.showsRail {
            HStack(spacing: 0) {
                if showsOrder {
                    FriendsOrderChip(arrangement: arrangement(sections, rail: rail), onChoose: { choose($0) })
                        .padding(.leading, MeeshySpacing.lg)
                        .padding(.vertical, MeeshySpacing.xs)
                }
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
                } else {
                    Spacer(minLength: 0)
                }
            }
        }
    }

    /// Le tri choisi au menu « Classer » : il range tout de suite, et l'appareil le garde (L3).
    private func choose(_ choice: FriendsOrderChoice) {
        storedOrder = choice
        FriendsOrderDefaultsStore.shared.save(choice)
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
                        friendRows(arrangement(sections, rail: rail))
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
        await flames.load()
    }

    private func header(_ section: MyFriendsSection, count: Int) -> some View {
        MeeshySectionHeader(title: section.title, count: count)
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.top, MeeshySpacing.md)
            .padding(.bottom, MeeshySpacing.xs)
            .accessibilityIdentifier("contacts.section.\(section.rawValue)")
    }

    /// Mes amis, dans l'ordre du tri ; sous le tri par cercle, chaque niveau sous son en-tête (L4).
    @ViewBuilder
    private func friendRows(_ arranged: FriendsArrangement) -> some View {
        if let groups = arranged.circleGroups {
            ForEach(Array(groups.enumerated()), id: \.offset) { _, group in
                if case .circle(let level)? = group.header {
                    FriendsCircleHeader(level: level).equatable()
                }
                ForEach(group.items, id: \.id) { friendRow($0) }
            }
        } else {
            ForEach(arranged.friends, id: \.id) { friendRow($0) }
        }
    }

    private func friendRow(_ friend: FriendRequestUser) -> some View {
        LiveFriendRow(
            friend: friend,
            flameDays: FriendRowFlame.days(flames.snapshot(for: friend.id)),
            isDark: colorScheme == .dark,
            onOpen: { router.openProfileSheet(ProfileSheetUser(username: friend.username)) },
            onRename: { beginRename(friend) },
            onReach: { reach(friend, opening: $0) }
        )
        .countsImpression(of: statusViewModel.statusForUser(userId: friend.id)?.id) {
            statusViewModel.trackImpression($0)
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
                preview: preview(of: contact),
                onAction: { contact.isOnMeeshy ? write(to: contact) : invite(contact) }
            )
            .equatable() }
        }
    }

    /// L'aperçu d'un contact du carnet qui est sur Meeshy (K1) : son profil, lui écrire, le bloquer.
    private func preview(of contact: DirectoryContact) -> PersonPreviewMenu? {
        guard let user = contact.matchedUser else { return nil }
        return PersonPreviewMenu(
            person: FriendRequestUser(previewing: user, contactName: contact.displayName),
            relation: .stranger,
            presence: PresenceManager.shared.resolvedState(userId: user.id, isOnline: user.isOnline, lastActiveAt: user.lastActiveAt),
            onOpen: { router.openProfileSheet(ProfileSheetUser(username: user.username)) },
            onWrite: { write(to: contact) }
        )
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

/// La ligne d'un ami — dans « Mes amis » et dans la section Amis de la vue Amis (vue Amis v2, #22468). L'avatar entier
/// du kit (anneau, humeur, présence, pastille de cercle) ; la batterie pendant un épisode, en haut à gauche ; ce qu'il
/// écoute, en orbite autour de l'avatar ; la flamme d'amitié à côté du nom tant qu'elle court ; sous le `@pseudo`, la
/// ligne de détail. Un élément ne paraît que si sa donnée est servie ; « En ligne » ne s'écrit plus, le point vert le
/// dit et VoiceOver le lit. Toucher l'identité ouvre le profil ; à droite, les deux gestes de `FriendReachButtons`.
/// Un appui long, OÙ QUE le doigt se pose sur la ligne — l'avatar, le texte, le vide, un geste —, ouvre son aperçu et
/// le menu de ce qu'on peut faire avec lui (`FriendPreviewMenu`, B1–B2 ; v3, K1) ; « Renommer » y est offert si
/// l'hôte le sait faire.
///
/// Cellule feuille : `==` sur ses seules entrées de VALEUR (closures exclues) — une ligne ne se réévalue que si la
/// personne, son humeur, sa présence, son cercle, sa flamme, ce qu'elle vit ou le thème change, plus à chaque
/// publication de `StatusViewModel`.
struct FriendRow: View, Equatable {
    let user: FriendRequestUser
    let moodEmoji: String?
    /// La présence résolue (`PresenceManager.resolvedState`), la même que le point de l'avatar.
    let presence: PresenceState
    /// Mon cercle avec lui, tel que servi ; `nil` : aucun lien, la ligne de détail ne le dit pas.
    var circle: RelationLevel? = nil
    /// Les jours de la flamme d'amitié, tant que la série de notre conversation directe court.
    var flameDays: Int? = nil
    /// Ce qu'il vit en direct : son écoute, sa batterie, la distance d'un Sang.
    var live: FriendLiveSignals = FriendLiveSignals()
    let isDark: Bool
    let onOpen: () -> Void
    var onRename: (() -> Void)?
    let onMoodTap: ((CGPoint) -> Void)?
    /// Écrire (`nil`), ou ouvrir le panneau d'ajout de la conversation.
    let onReach: (ConversationComposerDoor?) -> Void

    private var theme: ThemeManager { ThemeManager.shared }

    static func == (lhs: FriendRow, rhs: FriendRow) -> Bool {
        lhs.user == rhs.user && lhs.moodEmoji == rhs.moodEmoji && lhs.presence == rhs.presence
            && lhs.circle == rhs.circle && lhs.flameDays == rhs.flameDays && lhs.live == rhs.live
            && lhs.isDark == rhs.isDark
    }

    /// L'écoute peinte en orbite : servie, et sur un avatar assez grand pour qu'elle se lise.
    private var orbit: AvatarListening? {
        guard let listening = live.listening,
              AvatarListeningOverlay.paints(userId: user.id, avatarSize: FriendRowLayout.avatarSize) else { return nil }
        return listening
    }

    private var detail: [FriendRowDetail.Part] {
        FriendRowDetail.parts(circle: circle, distance: live.distance, presence: presence,
                              lastActiveAt: user.lastActiveAt, at: Date())
    }

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            identity
            FriendReachButtons(userId: user.id, name: user.shownName, onReach: onReach)
        }
        .padding(.horizontal, FriendRowLayout.leadingInset)
        .padding(.vertical, FriendRowLayout.verticalPadding(isListening: orbit != nil, avatarSize: FriendRowLayout.avatarSize))
        // K1 : l'aperçu se pose sur la ligne ENTIÈRE, marges comprises — posé sur la seule identité, il manquait
        // sous les gestes et dans le vide. Avant `accessibilityElement` : VoiceOver garde ses actions sur l'identité.
        .contentShape(Rectangle())
        .modifier(FriendPreviewMenu(friend: user, moodEmoji: moodEmoji, presence: presence, circle: circle,
                                    flameDays: flameDays, live: live, onOpen: onOpen, onWrite: { onReach(nil) },
                                    onRename: onRename))
        .meeshyMotion(.rise, value: orbit)
        .accessibilityElement(children: .contain)
    }

    private var identity: some View {
        let name = user.shownName
        let parts = detail
        return Button(action: onOpen) {
            HStack(spacing: FriendRowLayout.identityGap(avatarSize: FriendRowLayout.avatarSize)) {
                avatar(name: name)

                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    nameLine(name)

                    Text("@\(user.username)")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(theme.textMuted)
                        .lineLimit(1)

                    if !parts.isEmpty {
                        FriendRowDetailLine(parts: parts, isDark: isDark).equatable()
                    }
                }

                Spacer(minLength: MeeshySpacing.xs)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(FriendRowSpeech.label(
            name: name,
            username: user.username,
            presence: presence,
            detail: parts,
            flameDays: flameDays,
            battery: live.battery,
            listening: orbit
        ))
    }

    private func avatar(name: String) -> some View {
        MeeshyAvatar(
            name: name,
            context: FriendRowLayout.avatarContext,
            accentColor: DynamicColorGenerator.colorForName(name),
            avatarURL: user.avatar,
            moodEmoji: moodEmoji,
            presenceState: presence,
            ring: user.avatarRing,
            circleUserId: user.id,
            onMoodTap: onMoodTap
        )
        // Ce qu'il écoute (#19854), en orbite : décoratif, le libellé de la ligne dit « En ce moment : … ».
        .overlay {
            if let orbit {
                AvatarListeningOrbit(listening: orbit, avatarSize: FriendRowLayout.avatarSize)
                    .accessibilityHidden(true)
            }
        }
        // Sa batterie pendant un épisode (#14147) : la capsule en haut à gauche, rien hors épisode.
        .overlay(alignment: .topLeading) {
            if let battery = live.battery {
                BatteryGlyph(state: battery, size: BatteryGlyph.size(onAvatar: FriendRowLayout.avatarSize))
                    .equatable()
                    .modifier(AvatarBatteryPlacement(avatarSize: FriendRowLayout.avatarSize))
            }
        }
    }

    /// Le nom, et à côté la flamme d'amitié quand une série court.
    private func nameLine(_ name: String) -> some View {
        HStack(spacing: MeeshySpacing.xs) {
            Text(name)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(theme.textPrimary)
                .lineLimit(1)

            if let flameDays {
                FriendFlamePill(days: flameDays).equatable()
            }
        }
    }
}

// MARK: - Écrire à un ami, lui envoyer une photo

/// Les deux gestes d'une ligne d'ami, sans texte visible. Chacun ouvre (ou crée) la conversation directe :
/// - le message, pour écrire ;
/// - la photo : un toucher ouvre le GRAND panneau d'ajout du composeur (#22619) — photos, caméra, fichiers… —,
///   plus la caméra directe (vue Amis v3, Q1). Aucun appui long ici : il est à l'aperçu de la ligne (K1).
struct FriendReachButtons: View {
    let userId: String
    let name: String
    let onReach: (ConversationComposerDoor?) -> Void

    var body: some View {
        HStack(spacing: MeeshySpacing.xs) {
            Button { onReach(nil) } label: { glyph("bubble.left.fill") }
                .buttonStyle(.plain)
                .accessibilityLabel(String(localized: "friends.row.write.a11y", defaultValue: "Écrire à \(name)", bundle: .main))
                .accessibilityIdentifier("friends.row.write.\(userId)")
            Button { onReach(.attachments) } label: { glyph("camera.fill") }
                .buttonStyle(.plain)
                .accessibilityLabel(String(localized: "friends.row.send.a11y", defaultValue: "Envoyer une photo ou un fichier à \(name)", bundle: .main))
                .accessibilityIdentifier("friends.row.camera.\(userId)")
        }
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

/// Renommer un ami (#21418) : le nom part, et un échec se dit. Partagé par « Mes amis » et la vue Amis, où « Renommer »
/// vit au menu de l'aperçu de la ligne.
enum FriendRename {
    static func apply(_ friend: FriendRequestUser, to name: String, in viewModel: ContactsListViewModel) async {
        guard await !viewModel.renameFriend(userId: friend.id, to: name) else { return }
        FeedbackToastManager.shared.showError(String(localized: "contacts.list.rename.error", defaultValue: "Impossible de renommer ce contact", bundle: .main))
    }
}

/// L'alerte « Renommer » d'un ami (#21418) : le champ part du nom affiché ; valider un texte le
/// change, valider un champ vide rend à la personne son nom de profil.
struct FriendRenameAlert: ViewModifier {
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
