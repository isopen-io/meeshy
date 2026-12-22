import SwiftUI
import Combine
import MeeshySDK

public struct CommunityInviteScreen<ViewModel: CommunityInviteModeling>: View {
    @ObservedObject private var viewModel: ViewModel
    @Environment(\.colorScheme) private var colorScheme
    private var theme: ThemePalette { ThemePalette(colorScheme: colorScheme) }
    @Environment(\.dismiss) private var dismiss

    /// Fermeture fournie par l'hôte. `nil` = présentation modale classique, on
    /// retombe sur `dismiss()`. Indispensable dès que la vue n'est PAS présentée
    /// modalement (poussée dans une pile, posée dans le panneau droit iPad) :
    /// `dismiss()` y est un no-op et « Done » ne fermait alors rien.
    private let onDone: (() -> Void)?

    public init(viewModel: ViewModel, onDone: (() -> Void)? = nil) {
        self.viewModel = viewModel
        self.onDone = onDone
    }

    private var chrome: CommunityInviteChrome { CommunityInviteChrome.resolve(hostCloses: onDone != nil) }

    public var body: some View {
        if chrome.wrapsInNavigationStack {
            NavigationStack { content }
        } else {
            content
        }
    }

    private var content: some View {
        ZStack {
            theme.backgroundPrimary.ignoresSafeArea()

            VStack(spacing: 0) {
                searchBar
                if let notice = viewModel.inviteNotice {
                    CommunityInviteNoticeRow(text: notice.text)
                }
                resultsList
            }
        }
        .navigationTitle(String(localized: "community.invite.title", defaultValue: "Invite Members", bundle: .module))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button(String(localized: "common.done", defaultValue: "Terminé", bundle: .module)) {
                    if let onDone { onDone() } else { dismiss() }
                }
                    .foregroundStyle(theme.textSecondary)
            }
        }
    }

    // MARK: - Search Bar

    private var searchBar: some View {
        HStack(spacing: MeeshySpacing.smPlus) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(theme.textMuted)
            TextField(String(localized: "community.invite.search.placeholder", defaultValue: "Search users...", bundle: .module), text: $viewModel.searchText)
                .font(MeeshyFont.relative(MeeshyFont.calloutSize, design: .rounded))
                .foregroundStyle(theme.textPrimary)
                .textFieldStyle(.plain)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled(true)
                .onSubmit { Task { await viewModel.searchUsers() } }
        }
        .padding(MeeshySpacing.md)
        .background(theme.backgroundSecondary.opacity(0.5))
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.md)
    }

    // MARK: - Results

    private var resultsList: some View {
        Group {
            if viewModel.isSearching {
                ProgressView()
                    .tint(MeeshyColors.indigo500)
                    .frame(maxHeight: .infinity)
            } else if viewModel.searchResults.isEmpty && !viewModel.searchText.isEmpty {
                EmptyStateView(
                    icon: "person.crop.circle.badge.questionmark",
                    title: String(localized: "community.invite.empty.title", defaultValue: "No Users Found", bundle: .module)
                )
            } else if !viewModel.invitedUserIds.isEmpty {
                VStack(spacing: MeeshySpacing.md) {
                    invitedSection
                    searchResultsSection
                }
            } else {
                searchResultsSection
            }
        }
    }

    @ViewBuilder
    private var invitedSection: some View {
        if !viewModel.recentlyInvited.isEmpty {
            VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
                Text(String(localized: "community.invite.recentlyInvited", defaultValue: "Recently Invited", bundle: .module))
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .bold, design: .rounded))
                    .foregroundStyle(theme.textMuted)
                    .textCase(.uppercase)
                    .padding(.horizontal, MeeshySpacing.lg)

                ForEach(viewModel.recentlyInvited, id: \.id) { user in
                    inviteRow(user: user, alreadyInvited: true)
                }
            }
        }
    }

    private var searchResultsSection: some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                ForEach(viewModel.searchResults, id: \.id) { user in
                    let isInvited = viewModel.invitedUserIds.contains(user.id)
                    inviteRow(user: user, alreadyInvited: isInvited)

                    if user.id != viewModel.searchResults.last?.id {
                        Divider().padding(.leading, 68)
                    }
                }
            }
        }
    }

    private func inviteRow(user: UserSearchResult, alreadyInvited: Bool) -> some View {
        HStack(spacing: MeeshySpacing.md) {
            MeeshyAvatar(
                name: user.displayName ?? user.username,
                context: .userListItem,
                accentColor: DynamicColorGenerator.colorForName(user.username),
                avatarURL: user.avatar,
                presenceState: UserPresence(isOnline: user.isOnline ?? false).state,
                ring: user.avatarRing
            )

            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(user.displayName ?? user.username)
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold, design: .rounded))
                    .foregroundStyle(theme.textPrimary)
                    .lineLimit(1)

                Text("@\(user.username)")
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .regular))
                    .foregroundStyle(theme.textSecondary)
            }

            Spacer()

            // La coche prend la place du bouton, là où on a touché (.morph) ; l'attente se dit par le bouton du kit.
            Group {
                if alreadyInvited {
                    Image(systemName: "checkmark.circle.fill")
                        .meeshyScaledFont(MeeshyIconSize.xl)
                        .foregroundStyle(MeeshyColors.success)
                        .meeshyTransition(.scale.combined(with: .opacity))
                } else {
                    MeeshyButton(String(localized: "community.invite.button", defaultValue: "Invite", bundle: .module),
                                 kind: .primary, size: .s36, isPending: viewModel.invitingUserId == user.id,
                                 action: { Task { await viewModel.inviteUser(userId: user.id) } })
                        .disabled(viewModel.invitingUserId == user.id)
                        .meeshyTransition(.opacity)
                }
            }
            .meeshyMotion(.morph, value: alreadyInvited)
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.smPlus)
    }
}

/// La phrase d'une invitation refusée, sous la recherche : lue par VoiceOver dès
/// qu'elle paraît, jamais en bandeau qui recouvre les résultats.
struct CommunityInviteNoticeRow: View {
    let text: String
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: MeeshySpacing.sm) {
            Image(systemName: "exclamationmark.circle.fill")
                .foregroundStyle(MeeshyColors.warning)
                .accessibilityHidden(true)
            Text(text)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, design: .rounded))
                .foregroundStyle(ThemePalette(colorScheme: colorScheme).textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.bottom, MeeshySpacing.sm)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("community.invite.notice")
        .task(id: text) { AdaptiveAccessibility.announce(text) }
    }
}

/// Qui porte la barre de l'écran d'invitation (#18290 N5). En feuille, l'écran tient sa
/// propre pile ; poussé dans la pile du Router ou posé à la racine du panneau iPad, il
/// emprunte celle de l'hôte, qui le ferme : SwiftUI ne prend pas en charge une pile
/// imbriquée dans une destination de pile.
nonisolated enum CommunityInviteChrome: Equatable, Sendable {
    case ownStack
    case hostStack

    nonisolated static func resolve(hostCloses: Bool) -> CommunityInviteChrome {
        hostCloses ? .hostStack : .ownStack
    }

    var wrapsInNavigationStack: Bool { self == .ownStack }
}
