import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

struct ContactsListTab: View {
    @ObservedObject var viewModel: ContactsListViewModel
    /// Répertoire (carnet d'adresses synchronisé). Vit au niveau du hub pour
    /// que la liste survive aux allers-retours entre filtres.
    @ObservedObject var phonebookViewModel: PhonebookViewModel
    /// Filleuls de l'affiliation.
    @ObservedObject var affiliatesViewModel: AffiliatesViewModel
    var isActive: Bool = true
    var onScrollOffsetChange: (CGFloat) -> Void = { _ in }
    @Environment(\.routerCommands) private var router
    @EnvironmentObject private var statusViewModel: StatusViewModel
    @Environment(\.colorScheme) private var colorScheme
    @State private var renameTarget: FriendRequestUser?
    @State private var renameText = ""

    var body: some View {
        VStack(spacing: 0) {
            filterChips
            content
        }
        .task { await viewModel.loadFriends() }
        .modifier(FriendRenameAlert(target: $renameTarget, text: $renameText) { friend, name in
            Task { await rename(friend, to: name) }
        })
    }

    private func rename(_ friend: FriendRequestUser, to name: String) async {
        guard await !viewModel.renameFriend(userId: friend.id, to: name) else { return }
        FeedbackToastManager.shared.showError(String(localized: "contacts.list.rename.error", defaultValue: "Impossible de renommer ce contact", bundle: .main))
    }

    private func beginRename(_ friend: FriendRequestUser) {
        renameText = friend.shownName
        renameTarget = friend
    }

    // MARK: - Filter Chips

    private var filterChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: MeeshySpacing.sm) {
                ForEach(ContactFilter.allCases, id: \.self) { filter in
                    chipButton(filter)
                }
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.vertical, MeeshySpacing.smPlus)
        }
    }

    private func chipButton(_ filter: ContactFilter) -> some View {
        let isActive = viewModel.activeFilter == filter
        let countSuffix: String = {
            if filter == .phonebook {
                let count = phonebookViewModel.contacts.count
                return count > 0 ? " (\(count))" : ""
            }
            if filter == .affiliates {
                let count = affiliatesViewModel.referrals.count
                return count > 0 ? " (\(count))" : ""
            }
            guard filter == .all || filter == .online else { return "" }
            let count = filter == .all ? viewModel.friends.count : viewModel.onlineCount
            return count > 0 ? " (\(count))" : ""
        }()

        return ContactsFilterChip(title: "\(filter.title)\(countSuffix)", isSelected: isActive) {
            viewModel.setFilter(filter)
        }
        .accessibilityLabel(String(format: String(localized: "contacts.list.filter-a11y", defaultValue: "Filtre : %@%@", bundle: .main), filter.title, countSuffix))
    }

    // MARK: - Content

    @ViewBuilder
    private var content: some View {
        if viewModel.activeFilter == .phonebook {
            PhonebookListView(
                viewModel: phonebookViewModel,
                isActive: isActive,
                onScrollOffsetChange: onScrollOffsetChange
            )
        } else if viewModel.activeFilter == .affiliates {
            AffiliatesListView(
                viewModel: affiliatesViewModel,
                isActive: isActive,
                onScrollOffsetChange: onScrollOffsetChange
            )
        } else if viewModel.loadState == .loading && viewModel.friends.isEmpty {
            ContactsSkeletonList()
        } else {
            friendsList(viewModel.filteredFriends)   // filtré UNE fois par rendu
        }
    }

    @ViewBuilder
    private func friendsList(_ friends: [FriendRequestUser]) -> some View {
        if friends.isEmpty { emptyState } else { searchableList(friends) }
    }

    // MARK: - Searchable List

    private func searchableList(_ friends: [FriendRequestUser]) -> some View {
        VStack(spacing: 0) {
            ContactsSearchField(
                placeholder: String(localized: "contacts.list.search-placeholder", defaultValue: "Rechercher un contact", bundle: .main),
                query: $viewModel.searchQuery
            )
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.bottom, MeeshySpacing.xs)

            ScrollView(.vertical, showsIndicators: false) {
                ContactsScrollSentinel()
                LazyVStack(spacing: 0) {
                    ForEach(friends, id: \.id) { friend in
                        LivePresence { ContactRow(
                            user: friend,
                            moodEmoji: statusViewModel.statusForUser(userId: friend.id)?.moodEmoji,
                            presence: PresenceManager.shared.resolvedState(userId: friend.id, isOnline: friend.isOnline, lastActiveAt: friend.lastActiveAt),
                            isDark: colorScheme == .dark,
                            onOpen: { router.openProfileSheet(ProfileSheetUser(username: friend.username)) },
                            onRename: { beginRename(friend) },
                            onMoodTap: statusViewModel.moodTapHandler(for: friend.id)
                        )
                        .equatable() }
                        .countsImpression(of: statusViewModel.statusForUser(userId: friend.id)?.id) {
                            statusViewModel.trackImpression($0)
                        }
                    }
                }
                .padding(.top, MeeshySpacing.xs)
            }
            .reportsContactsScroll(active: isActive, onChange: onScrollOffsetChange)
            .refreshable { await viewModel.loadFriends(forceNetwork: true) }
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

// MARK: - Contact Row

/// Cellule feuille : `==` sur ses seules entrées de VALEUR (closures exclues) —
/// une ligne ne se réévalue que si la personne, son humeur, sa présence ou le
/// thème change, plus à chaque publication de `StatusViewModel`.
private struct ContactRow: View, Equatable {
    let user: FriendRequestUser
    let moodEmoji: String?
    let presence: PresenceState
    let isDark: Bool
    let onOpen: () -> Void
    let onRename: () -> Void
    let onMoodTap: ((CGPoint) -> Void)?

    private var theme: ThemeManager { ThemeManager.shared }

    static func == (lhs: ContactRow, rhs: ContactRow) -> Bool {
        lhs.user == rhs.user && lhs.moodEmoji == rhs.moodEmoji
            && lhs.presence == rhs.presence && lhs.isDark == rhs.isDark
    }

    var body: some View {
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

                Spacer()

                Image(systemName: "chevron.forward")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(theme.textMuted.opacity(MeeshyOpacity.strong))
            }
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.vertical, MeeshySpacing.md)
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button(action: onRename) {
                Label(String(localized: "contacts.list.rename", defaultValue: "Renommer", bundle: .main), systemImage: "pencil")
            }
        }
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
            Text(String(localized: "contacts.list.rename.message", defaultValue: "Ce nom n'est visible que par toi. Laisse le champ vide pour retrouver son nom de profil.", bundle: .main))
        }
    }
}
