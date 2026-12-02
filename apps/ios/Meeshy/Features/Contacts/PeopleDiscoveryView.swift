import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La vue Amis** (#21317) — UNE liste, sans onglets.
///
/// Dans l'ordre, et chaque section absente quand elle est vide : « À répondre » (les demandes reçues),
/// « Suggestions » (les personnes proposées aujourd'hui), « En attente » (les demandes envoyées). La
/// recherche vit en tête : à deux caractères, ses résultats prennent la place des sections.
///
/// La barre d'outils ouvre le carnet (contacts sur Meeshy, à inviter, invitation par e-mail) et, par son
/// menu, les personnes bloquées.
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
    @ObservedObject private var friendship: FriendshipCache

    /// Offset de défilement relayé au header SANS invalider ce body : seul le
    /// `ScrollOffsetReader` monté autour du header se re-rend à chaque tick (#6226).
    @State private var scrollRelay = ScrollOffsetRelay()
    @State private var panel: FriendsPanel?

    init(initialTab: DiscoveryTab = .discover, friendship: FriendshipCache = .shared) {
        _panel = State(initialValue: FriendsPanel(initialTab: initialTab))
        self.friendship = friendship
    }

    private var sections: FriendsSections {
        FriendsSections.resolve(
            received: requestsVM.receivedRequests,
            sent: requestsVM.sentRequests,
            suggestions: suggestionsVM.suggestions,
            isHydrated: friendship.isHydrated,
            status: friendship.status(for:)
        )
    }

    var body: some View {
        VStack(spacing: 0) {
            ScrollOffsetReader(relay: scrollRelay) { offset in
                CollapsibleHeader(
                    title: String(localized: "friends.title", defaultValue: "Amis", bundle: .main),
                    scrollOffset: offset,
                    onBack: { router.pop() },
                    titleColor: theme.textPrimary,
                    backArrowColor: MeeshyColors.indigo500,
                    backgroundColor: theme.backgroundPrimary,
                    trailing: { FriendsToolbar(onOpen: { panel = $0 }) },
                    accessory: { AnyView(searchField) }
                )
            }
            list
        }
        .background(theme.backgroundPrimary.ignoresSafeArea())
        .navigationBarHidden(true)
        .task { await load(forceNetwork: false) }
        .adaptiveOnChange(of: discoverVM.searchQuery) { _, _ in
            Task { await discoverVM.performSearch() }
        }
        .adaptiveOnChange(of: friendship.pendingReceivedCount) { _, liveCount in
            guard FriendsSections.shouldReloadReceived(livePendingCount: liveCount, shownCount: requestsVM.receivedRequests.count) else { return }
            Task { await requestsVM.loadReceived(forceNetwork: true) }
        }
        .sheet(item: $panel) { panel in
            FriendsPanelSheet(panel: panel, discoverViewModel: discoverVM)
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

    private var list: some View {
        ScrollView(.vertical, showsIndicators: false) {
            ContactsScrollSentinel()
            content
                .padding(.top, MeeshySpacing.sm)
                .padding(.bottom, MeeshySpacing.xl)
        }
        .reportsContactsScroll(active: true, onChange: { scrollRelay.offset = $0 })
        .scrollDismissesKeyboard(.interactively)
        .refreshable { await load(forceNetwork: true) }
    }

    @ViewBuilder
    private var content: some View {
        let sections = self.sections
        if discoverVM.isQueryActive {
            DiscoverTab(viewModel: discoverVM)
        } else if !sections.isEmpty {
            FriendsSectionList(
                sections: sections,
                requestsViewModel: requestsVM,
                isDark: theme.mode.isDark,
                onOpenProfile: openProfile,
                onWrite: write(to:),
                onDismiss: { suggestion in Task { await suggestionsVM.dismiss(userId: suggestion.id) } }
            )
        } else if requestsVM.loadState == .loading || suggestionsVM.loadState == .loading {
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

    private func load(forceNetwork: Bool) async {
        async let received: Void = requestsVM.loadReceived(forceNetwork: forceNetwork)
        async let sent: Void = requestsVM.loadSent(forceNetwork: forceNetwork)
        async let suggested: Void = suggestionsVM.load(forceNetwork: forceNetwork)
        _ = await (received, sent, suggested)
    }

    private func openProfile(_ suggestion: FriendSuggestion) {
        router.openProfileSheet(ProfileSheetUser(
            userId: suggestion.id,
            username: suggestion.username,
            displayName: suggestion.displayName,
            avatarURL: suggestion.avatarUrl
        ))
    }

    private func write(to suggestion: FriendSuggestion) {
        Task {
            guard let conversation = await suggestionsVM.startConversation(with: suggestion.id) else { return }
            HapticFeedback.success()
            router.navigateToConversation(conversation)
        }
    }
}
