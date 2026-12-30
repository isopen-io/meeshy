import SwiftUI
import Combine
import MeeshySDK

// MARK: - NotificationListScreen

public struct NotificationListScreen<ViewModel: NotificationListModeling>: View {
    @Environment(\.colorScheme) private var colorScheme
    private var theme: ThemePalette { ThemePalette(colorScheme: colorScheme) }
    @ObservedObject private var viewModel: ViewModel

    public var onNotificationTap: ((APINotification) -> Void)?
    public var onDismiss: (() -> Void)?
    /// Exécute un geste de rangée (`NotificationQuickAction`) et dit s'il a
    /// abouti. `nil` : aucune rangée ne propose de geste.
    public var onQuickAction: (@MainActor (NotificationQuickAction) async -> Bool)?

    @State private var scrollRelay = ScrollOffsetRelay()
    /// Les personnes à qui « Se connecter » est parti depuis cet écran —
    /// posé AVANT l'aller-retour, retiré s'il échoue.
    @State private var connectRequestedIds: Set<String> = []

    private let brandColor = MeeshyColors.indigo500

    public init(
        viewModel: ViewModel,
        onNotificationTap: ((APINotification) -> Void)? = nil,
        onDismiss: (() -> Void)? = nil,
        onQuickAction: (@MainActor (NotificationQuickAction) async -> Bool)? = nil
    ) {
        self.viewModel = viewModel
        self.onNotificationTap = onNotificationTap
        self.onDismiss = onDismiss
        self.onQuickAction = onQuickAction
    }

    public var body: some View {
        VStack(spacing: 0) {
            header
            filterBar
            notificationList
        }
        .background(theme.backgroundGradient.ignoresSafeArea())
        .task { await viewModel.loadInitial() }
    }

    // MARK: - Gestes de rangée (#8105)

    /// « Écrire » ouvre ailleurs, la notification est donc lue ; « Se
    /// connecter » s'affiche envoyé tout de suite et se défait s'il échoue.
    private func runQuickAction(_ action: NotificationQuickAction,
                                on notification: APINotification,
                                perform: @escaping (NotificationQuickAction) async -> Bool) {
        Task {
            await viewModel.markRead(notification)
            guard case .connect(let userId) = action else {
                _ = await perform(action)
                return
            }
            connectRequestedIds.insert(userId)
            if !(await perform(action)) { connectRequestedIds.remove(userId) }
        }
    }

    // MARK: - Header

    private var header: some View {
        VStack(spacing: 0) {
            // Seul ce reader se re-rend au fil du scroll — la racine écrit
            // `scrollRelay.offset` sans s'y abonner (P1-1).
            ScrollOffsetReader(relay: scrollRelay) { offset in
                CollapsibleHeader(
                    title: String(localized: "notifications.title", defaultValue: "Notifications", bundle: .module),
                    scrollOffset: offset,
                    onBack: { onDismiss?() },
                    titleColor: theme.textPrimary,
                    backArrowColor: brandColor,
                    backgroundColor: theme.backgroundPrimary,
                    trailing: {
                        if viewModel.unreadCount > 0 {
                            Button {
                                Task { await viewModel.markAllRead() }
                            } label: {
                                Text(String(localized: "notifications.markAllRead", defaultValue: "Tout lire", bundle: .module))
                                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                                    .foregroundColor(brandColor)
                            }
                        } else {
                            EmptyView()
                        }
                    }
                )
            }
        }
    }

    // MARK: - Filter Bar

    /// #7169 puis #8958 — la puce s'allume et la liste se redessine TOUT DE
    /// SUITE, depuis ce qui est déjà chargé ; la page serveur de la catégorie
    /// arrive ensuite, sans spinner (`select`). Le compte des non lues se lit
    /// SUR la puce « Non lues », nulle part ailleurs (#25399).
    private var filterBar: some View {
        let unreadCount = viewModel.unreadCount
        return MeeshyChipRow(
            NotificationCategory.allCases.map { filterChip(category: $0, unreadCount: unreadCount) },
            selection: [viewModel.selectedCategory.rawValue],
            label: String(localized: "notifications.filters.label", defaultValue: "Filtrer les notifications", bundle: .module),
            mode: .single,
            layout: .scroll,
            surface: .theme,
            inset: MeeshySpacing.lg,
            chipLabel: { chip, ink in
                HStack(spacing: MeeshySpacing.xs) {
                    Text(verbatim: chip.title)
                    if let category = NotificationCategory(rawValue: chip.id),
                       let count = NotificationListRecipe.chipCount(for: category, unreadCount: unreadCount) {
                        MeeshyBadge(.count(count), surface: .tonal, tint: ink, size: .s18)
                            .accessibilityHidden(true)
                    }
                }
            },
            onChange: { _, tapped in
                guard let category = NotificationCategory(rawValue: tapped) else { return }
                Task { await viewModel.select(category) }
            }
        )
        .padding(.vertical, MeeshySpacing.sm)
    }

    /// La puce porte la VALEUR BRUTE de la catégorie : `MeeshyChip` exige un
    /// identifiant `Sendable` non isolé, ce que la catégorie (isolée au
    /// MainActor par défaut dans MeeshyUI) ne fournit pas.
    private func filterChip(category: NotificationCategory, unreadCount: Int) -> MeeshyChip<String> {
        let count = NotificationListRecipe.chipCount(for: category, unreadCount: unreadCount)
        return MeeshyChip(
            id: category.rawValue,
            title: category.label,
            systemImage: category.icon,
            tint: Color(hex: category.color),
            accessibilityLabel: count.map { NotificationListCopy.unreadLabel(count: $0) }
        )
    }

    // MARK: - List

    private var filteredNotifications: [APINotification] {
        viewModel.filteredNotifications
    }

    private var notificationList: some View {
        Group {
            if viewModel.isLoading && viewModel.notifications.isEmpty {
                NotificationListSkeleton()
            } else if viewModel.loadDidFail && viewModel.notifications.isEmpty {
                // La panne AVANT le vide : sans cet ordre, une erreur réseau
                // se lit « Aucune notification ».
                NotificationListErrorState(brandColor: brandColor) {
                    Task { await viewModel.loadInitial() }
                }
            } else if filteredNotifications.isEmpty {
                emptyState
            } else {
                List {
                    // Le lecteur de décalage du chemin iOS 16–17 : une ligne de
                    // hauteur nulle, en tête.
                    GeometryReader { geo in
                        Color.clear.preference(
                            key: ScrollOffsetPreferenceKey.self,
                            value: geo.frame(in: .named("scroll")).minY
                        )
                    }
                    .frame(height: 0)
                    .notificationListRow()

                    ForEach(filteredNotifications) { notification in
                        notificationRow(notification)
                    }

                    if viewModel.hasMore {
                        ProgressView()
                            .frame(maxWidth: .infinity)
                            .padding()
                            .notificationListRow()
                            .onAppear {
                                Task { await viewModel.loadMore() }
                            }
                    }
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
                .environment(\.defaultMinListRowHeight, 0)
                .meeshyMotion(.rise, value: filteredNotifications.map(\.id))
                .coordinateSpace(name: "scroll")
                .onPreferenceChange(ScrollOffsetPreferenceKey.self) { scrollRelay.offset = $0 }   // iOS 16–17
                .trackScrollContentOffset { scrollRelay.offset = -$0 }                            // iOS 18+ (preference path is dead there)
                .refreshable {
                    await viewModel.refresh()
                }
            }
        }
    }

    private func notificationRow(_ notification: APINotification) -> some View {
        NotificationRowView(
            notification: notification,
            onTap: {
                Task { await viewModel.markRead(notification) }
                onNotificationTap?(notification)
            },
            onMarkRead: {
                Task { await viewModel.markRead(notification) }
            },
            onDelete: {
                Task { await viewModel.deleteNotification(notification) }
            },
            onQuickAction: onQuickAction.map { perform in
                { action in runQuickAction(action, on: notification, perform: perform) }
            },
            isConnectRequested: notification.senderId.map(connectRequestedIds.contains) ?? false,
            isFriend: notification.senderId.map { FriendshipCache.shared.isFriend($0) } ?? false,
            protectedTitle: viewModel.protectedTitle(for: notification)
        )
        .equatable()
        .notificationListRow()
        // #8958 — le glissement vers la gauche VIDE la ligne.
        // Il vit ici et non dans la rangée : `.swipeActions` n'a
        // d'effet que dans une `List`.
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            Button(role: .destructive) {
                Task { await viewModel.deleteNotification(notification) }
            } label: {
                Label(
                    String(localized: "notifications.swipe.delete", defaultValue: "Supprimer", bundle: .module),
                    systemImage: "trash.fill"
                )
            }
            if !notification.isRead {
                Button {
                    Task { await viewModel.markRead(notification) }
                } label: {
                    Label(
                        String(localized: "notifications.swipe.read", defaultValue: "Lu", bundle: .module),
                        systemImage: "envelope.open.fill"
                    )
                }
                .tint(brandColor)
            }
        }
    }

    // MARK: - States
    //
    // Le squelette et l'état d'erreur vivent dans `NotificationListStates.swift`
    // — voir son en-tête pour ce qu'ils remplacent (un spinner sur cache vide,
    // et une panne qui se lisait « Aucune notification »).

    private var emptyState: some View {
        let category = viewModel.selectedCategory
        return MeeshyStateBlock(
            kind: .empty,
            title: emptyMessage(for: category),
            primary: emptyExit(for: category),
            art: .glyph,
            tint: Color(hex: category.color),
            systemImage: category.icon
        )
    }

    /// La sortie du vide (`NotificationListRecipe.emptyExit`) : revenir à
    /// « Toutes » depuis un filtre, actualiser quand « Toutes » est vide.
    private func emptyExit(for category: NotificationCategory) -> MeeshyStateBlockAction {
        switch NotificationListRecipe.emptyExit(for: category) {
        case .showAll:
            return MeeshyStateBlockAction(
                title: String(localized: "notifications.empty.showAll", defaultValue: "Tout voir", bundle: .module)
            ) {
                Task { await viewModel.select(.all) }
            }
        case .refresh:
            return MeeshyStateBlockAction(
                title: String(localized: "notifications.empty.refresh", defaultValue: "Actualiser", bundle: .module),
                systemImage: "arrow.clockwise"
            ) {
                Task { await viewModel.refresh() }
            }
        }
    }

    private func emptyMessage(for category: NotificationCategory) -> String {
        switch category {
        case .all: return String(localized: "notifications.empty.all", defaultValue: "Aucune notification", bundle: .module)
        case .unread: return String(localized: "notifications.empty.unread", defaultValue: "Aucune notification non lue", bundle: .module)
        case .messages: return String(localized: "notifications.empty.messages", defaultValue: "Aucune notification de message", bundle: .module)
        case .reactions: return String(localized: "notifications.empty.reactions", defaultValue: "Aucune réaction", bundle: .module)
        case .mentions: return String(localized: "notifications.empty.mentions", defaultValue: "Aucune mention", bundle: .module)
        case .social: return String(localized: "notifications.empty.social", defaultValue: "Aucune notification sociale", bundle: .module)
        case .engagement: return String(localized: "notifications.empty.engagement", defaultValue: "Aucun engagement", bundle: .module)
        case .contacts: return String(localized: "notifications.empty.contacts", defaultValue: "Aucune notification de contact", bundle: .module)
        case .groups: return String(localized: "notifications.empty.groups", defaultValue: "Aucune notification de groupe", bundle: .module)
        case .calls: return String(localized: "notifications.empty.calls", defaultValue: "Aucun appel manqué", bundle: .module)
        case .translations: return String(localized: "notifications.empty.translations", defaultValue: "Aucune traduction", bundle: .module)
        case .system: return String(localized: "notifications.empty.system", defaultValue: "Aucune notification système", bundle: .module)
        }
    }
}

private extension View {
    /// Une ligne de la cloche dans la `List` : bord à bord, sans séparateur ni
    /// fond de cellule — la rangée dessine elle-même son fond de non-lu.
    func notificationListRow() -> some View {
        listRowInsets(EdgeInsets())
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
    }
}
