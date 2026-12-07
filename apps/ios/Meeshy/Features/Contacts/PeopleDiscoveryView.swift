import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La vue Amis** (#21317) — UNE liste, sans onglets.
///
/// Dans l'ordre, et chaque section absente quand elle est vide : « À répondre » (les demandes reçues),
/// « Amis » (mes amis, puis les demandes envoyées sous « En attente »), « Suggestions » (les personnes
/// proposées aujourd'hui). La recherche vit en tête : à deux caractères, les sections ne gardent que ce qui
/// répond — sur le nom, le @pseudo ou le nom personnel (M2) —, puis viennent les comptes Meeshy trouvés.
///
/// Sous la recherche, le rail de sections (planche `docs/product/vues-complexes-vue-finale.md`) : « Classer » en
/// première puce dès qu'il y a de quoi ranger (vue Amis v3, L1 : le tri de mes amis, gardé sur l'appareil), puis
/// « Tout » et une puce par section non vide, à partir de trois. Quand la section Amis est seule à l'écran, une
/// seconde rangée la filtre par cercle et par présence (M1). À chaque ouverture, la puce active est « Amis »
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
    /// Le tri de mes amis, tel que gardé sur l'appareil (L4) ; `nil` : rien de gardé, l'alphabet.
    @State private var storedOrder: FriendsOrderChoice? = FriendsOrderDefaultsStore.shared.stored()
    /// La puce de filtre touchée (M1) : « Tous » à chaque ouverture.
    @State private var friendsFilter: FriendsFilter = .all
    /// La conversation directe de chaque ami, lue une fois dans le cache : sa flamme, et le tri par série.
    @StateObject private var flames = FriendFlameDirectory()
    /// Mon cercle avec chaque ami, tel que servi : le tri par cercle et ses filtres.
    @Environment(\.avatarCircleLevels) private var circleLevels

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
            // La présence se lit en rangeant (« En ligne », le tri par activité) : seule la liste la suit en direct.
            LivePresence { list(sections, rail: rail) }
        }
        .background(theme.backgroundPrimary.ignoresSafeArea())
        .navigationBarHidden(true)
        .task { await flames.load() }
        // Le tri se garde sur l'appareil : au retour de « Mes amis », celui choisi là-bas range ici aussi.
        .onAppear { storedOrder = FriendsOrderDefaultsStore.shared.stored() }
        .task {
            await load(forceNetwork: false)
            hasLoaded = true
            settleRail(RailInputs(filled: self.sections.filled, isSearching: discoverVM.isQueryActive))
        }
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

    /// La section Amis rangée (L1–L5, M1) : le tri gardé, le filtre touché, ce que la vue sait de chaque ami. Les
    /// en-têtes et l'index ne se posent que lorsqu'elle est seule à l'écran (C3) ; pendant une recherche, rien ne se
    /// range. L'appelant est sous `LivePresence` : la présence lue ici suit le direct.
    private func arrangement(_ sections: FriendsSections, rail: MeeshySectionRail<FriendsSection>) -> FriendsArrangement {
        FriendsArrangement.make(
            friends: sections.friends,
            stored: storedOrder,
            requestedFilter: friendsFilter,
            alone: FriendsFilters.showsRow(visible: rail.visibleSections, isSearching: discoverVM.isQueryActive),
            isSearching: discoverVM.isQueryActive,
            facts: { FriendsKnownFacts.of($0, flames: flames, circles: circleLevels) }
        )
    }

    /// Le tri choisi au menu « Classer » : il range tout de suite, et l'appareil le garde (L4).
    private func choose(_ choice: FriendsOrderChoice) {
        storedOrder = choice
        FriendsOrderDefaultsStore.shared.save(choice)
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

    /// La recherche, puis les rails : tous restent sous l'en-tête quand la liste défile (loi 1).
    private func searchAndRail(_ sections: FriendsSections, rail: MeeshySectionRail<FriendsSection>) -> some View {
        VStack(spacing: 0) {
            searchField
            LivePresence { rails(sections, rail: rail) }
        }
    }

    /// Le rail : « Classer » en première puce (L1), puis les sections ; dessous, les filtres de la section Amis quand
    /// elle est seule à l'écran (M1).
    @ViewBuilder
    private func rails(_ sections: FriendsSections, rail: MeeshySectionRail<FriendsSection>) -> some View {
        let arranged = arrangement(sections, rail: rail)
        let showsOrder = FriendsArrangement.showsOrder(friends: sections.friends.count, isSearching: discoverVM.isQueryActive)
        if showsOrder || rail.showsRail {
            HStack(spacing: 0) {
                if showsOrder {
                    FriendsOrderChip(arrangement: arranged, onChoose: { choose($0) })
                        .padding(.leading, MeeshySpacing.lg)
                        .padding(.vertical, MeeshySpacing.xs)
                }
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
                } else {
                    Spacer(minLength: 0)
                }
            }
            .padding(.bottom, MeeshySpacing.xs)
        }
        if !arranged.chips.isEmpty {
            FriendsFilterRow(chips: arranged.chips, filter: arranged.filter) { friendsFilter = $0 }
                .padding(.bottom, MeeshySpacing.xs)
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

    /// La liste, et à droite l'index alphabétique (C1–C5) quand les amis sont rangés par lettre — sous l'alphabet
    /// seulement (L5) — et assez nombreux pour défiler : il reste posé pendant le défilement, la liste lui laisse sa
    /// place.
    private func list(_ sections: FriendsSections, rail: MeeshySectionRail<FriendsSection>) -> some View {
        let arranged = arrangement(sections, rail: rail)
        let friendGroups = arranged.letterGroups
        let indexed = arranged.showsIndex(isSearching: discoverVM.isQueryActive)
        return ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: false) {
                ContactsScrollSentinel()
                content(sections, rail: rail, arranged: arranged)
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
                         arranged: FriendsArrangement) -> some View {
        if discoverVM.isQueryActive {
            searchResults(sections)
        } else {
            sectionsOrState(sections, rail: rail, arranged: arranged)
        }
    }

    /// La recherche (M2) : d'abord ce qui répond dans mes sections — le nom, le @pseudo, le nom personnel —, dans
    /// leur ordre ; puis les comptes Meeshy que la recherche sert, sans redire ceux du dessus.
    @ViewBuilder
    private func searchResults(_ sections: FriendsSections) -> some View {
        let found = sections.matching(discoverVM.searchQuery)
        if !found.isEmpty {
            sectionList(found, shown: FriendsSection.allCases, arranged: nil)
                .padding(.bottom, MeeshySpacing.md)
        }
        DiscoverTab(viewModel: discoverVM, excluding: found.personIds)
    }

    private func sectionList(_ sections: FriendsSections, shown: [FriendsSection],
                             arranged: FriendsArrangement?) -> some View {
        FriendsSectionList(
            sections: sections,
            shown: shown,
            requestsViewModel: requestsVM,
            flames: flames,
            isDark: theme.mode.isDark,
            onOpenProfile: openProfile,
            onWrite: write(to:),
            onDismiss: { suggestion in Task { await suggestionsVM.dismiss(userId: suggestion.id) } },
            onOpenFriend: { router.openProfileSheet(ProfileSheetUser(username: $0.username)) },
            onReachFriend: reach(_:opening:),
            onRenameFriend: beginRename(_:),
            onWriteRequester: { reach($0, opening: nil) },
            arrangedFriends: arranged?.friends,
            friendGroups: arranged?.letterGroups,
            circleGroups: arranged?.circleGroups
        )
    }

    @ViewBuilder
    private func sectionsOrState(_ sections: FriendsSections, rail: MeeshySectionRail<FriendsSection>,
                                 arranged: FriendsArrangement) -> some View {
        if !sections.isEmpty {
            sectionList(sections, shown: rail.visibleSections, arranged: arranged)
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

    /// Écrire à une personne, ou lui envoyer une photo ou un fichier : la conversation directe s'ouvre (ou se crée),
    /// puis la porte demandée de son composeur — le panneau d'ajout, au toucher du glyphe photo (Q1).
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
