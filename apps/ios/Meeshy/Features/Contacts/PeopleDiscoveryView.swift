import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La vue Amis** (#21317) — UNE liste, sans onglets.
///
/// Dans l'ordre, et chaque section absente quand elle est vide : « À répondre » (les demandes reçues),
/// « Amis » (mes amis, puis les demandes envoyées sous « En attente »), « Suggestions » (les personnes
/// proposées aujourd'hui). La recherche vit en tête : à deux caractères, ses résultats prennent la place
/// des sections.
///
/// Sous la recherche, le rail de sections (planche `docs/product/vues-complexes-vue-finale.md`) : « Tout »,
/// puis une puce par section non vide, à partir de trois. À chaque ouverture, la puce active est « Amis »
/// dès que sa section se remplit (`FriendsSections.openingSelection`), « Tout » si elle reste vide.
/// L'en-tête porte Cercles (« Mes cercles »), Carnet (le carnet, en feuille) et le menu qui mène aux
/// personnes bloquées.
///
/// Poussée par le bouton Amis des en-têtes Chats et Feed, et par les liens existants
/// (`Route.peopleDiscovery(DiscoveryTab)`) : `.requests` et `.discover` mènent au haut de la liste,
/// `.blocked` ouvre la feuille des personnes bloquées.
struct PeopleDiscoveryView: View {
    private var theme: ThemeManager { ThemeManager.shared }
    @Environment(\.routerCommands) private var router

    @StateObject private var requestsVM = RequestsViewModel()
    @StateObject private var discoverVM = DiscoverViewModel()
    @StateObject private var suggestionsVM = FriendSuggestionsViewModel()
    /// Mes amis : la source de « Mes amis », cache d'abord.
    @StateObject private var friendsVM = ContactsListViewModel()
    @ObservedObject private var friendship: FriendshipCache

    /// Offset de défilement relayé au header SANS invalider ce body : seul le
    /// `ScrollOffsetReader` monté autour du header se re-rend à chaque tick (#6226).
    @State private var scrollRelay = ScrollOffsetRelay()
    @State private var panel: FriendsPanel?
    /// La puce gardée : « Amis » à chaque ouverture (posée une fois, `openingSettled`), gardée au retour
    /// d'un profil, d'une conversation ou de « Mes cercles ».
    @State private var railSelection: MeeshySectionRailItem<FriendsSection> = .all
    /// La puce d'ouverture est posée, ou l'utilisateur en a choisi une : le rail ne fait plus que la garder.
    @State private var openingSettled = false
    /// Le premier chargement est fini : une section Amis encore vide le restera, la puce d'ouverture est « Tout ».
    @State private var hasLoaded = false
    /// L'ami que « Renommer » (menu de son aperçu) renomme, et le nom en cours de saisie.
    @State private var renameTarget: FriendRequestUser?
    @State private var renameText = ""

    init(initialTab: DiscoveryTab = .discover, friendship: FriendshipCache = .shared) {
        _panel = State(initialValue: FriendsPanel(initialTab: initialTab))
        self.friendship = friendship
    }

    private var sections: FriendsSections {
        FriendsSections.resolve(
            received: requestsVM.receivedRequests,
            friends: friendsVM.friends,
            sent: requestsVM.sentRequests,
            suggestions: suggestionsVM.suggestions,
            isHydrated: friendship.isHydrated,
            status: friendship.status(for:),
            pendingReceived: friendship.pendingReceivedRequestId(from:)
        )
    }

    var body: some View {
        let sections = self.sections
        let isSearching = discoverVM.isQueryActive
        let rail = MeeshySectionRail(filled: sections.filled, requested: railSelection, isSearching: isSearching)
        let friendGroups = groupedFriends(sections, rail: rail, isSearching: isSearching)
        VStack(spacing: 0) {
            ScrollOffsetReader(relay: scrollRelay) { offset in
                CollapsibleHeader(
                    title: String(localized: "friends.title", defaultValue: "Amis", bundle: .main),
                    scrollOffset: offset,
                    onBack: { router.pop() },
                    titleColor: theme.textPrimary,
                    backArrowColor: MeeshyColors.indigo500,
                    backgroundColor: theme.backgroundPrimary,
                    trailing: { FriendsToolbar(onOpenCircles: { router.push(.contacts(.circles)) }, onOpen: { panel = $0 }) },
                    accessory: { AnyView(searchAndRail(sections, rail: rail)) }
                )
            }
            list(sections, rail: rail, friendGroups: friendGroups)
        }
        .background(theme.backgroundPrimary.ignoresSafeArea())
        .navigationBarHidden(true)
        .task {
            await load(forceNetwork: false)
            hasLoaded = true
            settleRail(RailInputs(filled: self.sections.filled, isSearching: discoverVM.isQueryActive))
        }
        // Ce que la vue montre n'est plus nouveau : la pastille du bouton Amis le retire (#26118).
        .onReceive(suggestionsVM.$suggestions) { FriendSuggestionsSeen().mark($0) }
        .adaptiveOnChange(of: discoverVM.searchQuery) { _, _ in
            Task { await discoverVM.performSearch() }
        }
        .adaptiveOnChange(of: friendship.pendingReceivedCount) { _, liveCount in
            guard FriendsSections.shouldReloadReceived(livePendingCount: liveCount, shownCount: requestsVM.receivedRequests.count) else { return }
            Task { await requestsVM.loadReceived(forceNetwork: true) }
        }
        .adaptiveOnChange(of: RailInputs(filled: sections.filled, isSearching: isSearching)) { _, inputs in
            settleRail(inputs)
        }
        .sheet(item: $panel) { panel in
            FriendsPanelSheet(panel: panel, discoverViewModel: discoverVM)
        }
        .modifier(FriendRenameAlert(target: $renameTarget, text: $renameText) { friend, name in
            Task { await FriendRename.apply(friend, to: name, in: friendsVM) }
        })
    }

    /// Mes amis rangés par lettre (C3), quand la section Amis est seule à l'écran ; `nil` sinon.
    private func groupedFriends(_ sections: FriendsSections, rail: MeeshySectionRail<FriendsSection>,
                                isSearching: Bool) -> [AlphabetGroup<FriendRequestUser>]? {
        guard FriendsSections.alphabetizesFriends(visible: rail.visibleSections, isSearching: isSearching) else { return nil }
        return AlphabetIndex.groups(sections.friends, name: \.shownName)
    }

    /// Ce dont dépend la puce gardée : les sections non vides et la recherche.
    private struct RailInputs: Equatable {
        let filled: [FriendsSection]
        let isSearching: Bool
    }

    /// Pose la puce d'ouverture une fois (« Amis », ou « Tout » quand la section reste vide), puis garde la
    /// puce choisie : une section qui se vide rend « Tout » (`MeeshySectionRail.kept`). Tant que la puce
    /// d'ouverture attend le chargement, `kept` ne peut pas la défaire : elle n'est pas encore posée.
    private func settleRail(_ inputs: RailInputs) {
        if !openingSettled, let opening = FriendsSections.openingSelection(filled: inputs.filled, isSearching: inputs.isSearching, isLoaded: hasLoaded) {
            railSelection = opening
            openingSettled = true
            return
        }
        railSelection = MeeshySectionRail<FriendsSection>.kept(requested: railSelection, filled: inputs.filled, isSearching: inputs.isSearching)
    }

    /// La recherche, puis le rail : tous deux restent sous l'en-tête quand la liste défile (loi 1).
    private func searchAndRail(_ sections: FriendsSections, rail: MeeshySectionRail<FriendsSection>) -> some View {
        VStack(spacing: 0) {
            searchField
            if rail.showsRail {
                ContactsSectionRail(
                    rail: rail,
                    label: String(localized: "friends.rail.label", defaultValue: "Sections de la vue Amis", bundle: .main),
                    identifier: "friends.rail",
                    title: { $0.title },
                    count: { sections.count(of: $0) },
                    key: { $0.rawValue },
                    onSelect: { railSelection = $0; openingSettled = true }
                )
                .padding(.bottom, MeeshySpacing.xs)
            }
        }
    }

    private var searchField: some View {
        ContactsSearchField(
            placeholder: String(localized: "contacts.discover.search-placeholder", defaultValue: "Rechercher un utilisateur Meeshy", bundle: .main),
            query: $discoverVM.searchQuery
        )
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.bottom, MeeshySpacing.sm)
        .accessibilityIdentifier("friends.search")
    }

    /// La liste, et à droite l'index alphabétique (C1–C5) quand les amis sont rangés par lettre et assez nombreux pour
    /// défiler : il reste posé pendant le défilement, la liste lui laisse sa place.
    private func list(_ sections: FriendsSections, rail: MeeshySectionRail<FriendsSection>,
                      friendGroups: [AlphabetGroup<FriendRequestUser>]?) -> some View {
        let indexed = friendGroups != nil
            && AlphabetIndex.showsRail(entries: sections.friends.count, isSearching: discoverVM.isQueryActive)
        return ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: false) {
                ContactsScrollSentinel()
                content(sections, rail: rail, friendGroups: friendGroups)
                    .padding(.top, MeeshySpacing.sm)
                    .padding(.bottom, MeeshySpacing.xl)
                    .padding(.trailing, indexed ? AlphabetIndexRail.listInset : 0)
            }
            .reportsContactsScroll(active: true, onChange: { scrollRelay.offset = $0 })
            .scrollDismissesKeyboard(.interactively)
            .refreshable { await load(forceNetwork: true) }
            .overlay(alignment: .trailing) {
                if indexed, let friendGroups {
                    AlphabetIndexRail(filled: AlphabetIndex.filled(friendGroups), identifier: "friends.index") { letter in
                        proxy.scrollTo(AlphabetIndex.anchor(letter, in: FriendsSectionList.indexScope), anchor: .top)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func content(_ sections: FriendsSections, rail: MeeshySectionRail<FriendsSection>,
                         friendGroups: [AlphabetGroup<FriendRequestUser>]?) -> some View {
        if discoverVM.isQueryActive {
            DiscoverTab(viewModel: discoverVM)
        } else {
            sectionsOrState(sections, rail: rail, friendGroups: friendGroups)
        }
    }

    @ViewBuilder
    private func sectionsOrState(_ sections: FriendsSections, rail: MeeshySectionRail<FriendsSection>,
                                 friendGroups: [AlphabetGroup<FriendRequestUser>]?) -> some View {
        if !sections.isEmpty {
            FriendsSectionList(
                sections: sections,
                shown: rail.visibleSections,
                requestsViewModel: requestsVM,
                isDark: theme.mode.isDark,
                onOpenProfile: openProfile,
                onWrite: write(to:),
                onDismiss: { suggestion in Task { await suggestionsVM.dismiss(userId: suggestion.id) } },
                onOpenFriend: { router.openProfileSheet(ProfileSheetUser(username: $0.username)) },
                onReachFriend: reach(_:opening:),
                onRenameFriend: beginRename(_:),
                friendGroups: friendGroups
            )
        } else if requestsVM.loadState == .loading || suggestionsVM.loadState == .loading || friendsVM.loadState == .loading {
            ContactsSkeletonList()
        } else {
            AdaptiveContentUnavailableView(
                String(localized: "friends.empty.title", defaultValue: "Rien de nouveau pour l'instant", bundle: .main),
                systemImage: "person.2"
            )
            .padding(.top, MeeshySpacing.xxxl)
        }
    }

    // MARK: - Actions

    private func beginRename(_ friend: FriendRequestUser) {
        renameText = friend.shownName
        renameTarget = friend
    }

    private func load(forceNetwork: Bool) async {
        async let received: Void = requestsVM.loadReceived(forceNetwork: forceNetwork)
        async let sent: Void = requestsVM.loadSent(forceNetwork: forceNetwork)
        async let suggested: Void = suggestionsVM.load(forceNetwork: forceNetwork)
        async let friends: Void = friendsVM.loadFriends(forceNetwork: forceNetwork)
        _ = await (received, sent, suggested, friends)
    }

    private func openProfile(_ suggestion: FriendSuggestion) {
        router.openProfileSheet(ProfileSheetUser(
            userId: suggestion.id,
            username: suggestion.username,
            displayName: suggestion.displayName,
            avatarURL: suggestion.avatarUrl
        ))
    }

    /// Écrire à un ami, ou lui envoyer une photo : la conversation directe s'ouvre (ou se crée), puis la
    /// porte demandée de son composeur — la caméra au toucher, le plateau des pièces jointes à l'appui long.
    private func reach(_ friend: FriendRequestUser, opening door: ConversationComposerDoor?) {
        Task {
            guard let conversation = await suggestionsVM.startConversation(with: friend.id) else { return }
            HapticFeedback.success()
            router.navigateToConversation(conversation, opening: door)
        }
    }

    private func write(to suggestion: FriendSuggestion) {
        Task {
            guard let conversation = await suggestionsVM.startConversation(with: suggestion.id) else { return }
            HapticFeedback.success()
            router.navigateToConversation(conversation)
        }
    }
}
