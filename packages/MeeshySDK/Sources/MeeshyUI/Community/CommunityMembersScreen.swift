import SwiftUI
import Combine
import MeeshySDK

public struct CommunityMembersScreen<ViewModel: CommunityMembersModeling, Invite: View>: View {
    @ObservedObject private var viewModel: ViewModel
    @Environment(\.colorScheme) private var colorScheme
    private var theme: ThemePalette { ThemePalette(colorScheme: colorScheme) }

    public var onInvite: (() -> Void)? = nil
    @State private var showInviteSheet = false
    @State private var rejecting: APICommunityJoinRequest?
    private let inviteSheet: () -> Invite

    public init(
        viewModel: ViewModel,
        onInvite: (() -> Void)? = nil,
        @ViewBuilder inviteSheet: @escaping () -> Invite
    ) {
        self.viewModel = viewModel
        self.onInvite = onInvite
        self.inviteSheet = inviteSheet
    }

    public var body: some View {
        ZStack {
            theme.backgroundPrimary.ignoresSafeArea()

            if viewModel.isLoading && viewModel.isEmpty {
                ProgressView()
                    .tint(MeeshyColors.indigo500)
            } else if viewModel.isEmpty {
                EmptyStateView(
                    icon: "person.3",
                    title: String(localized: "community.members.empty.title", defaultValue: "No Members", bundle: .module),
                    actionLabel: String(localized: "community.members.empty.action", defaultValue: "Invite", bundle: .module),
                    onAction: { onInvite?() }
                )
            } else {
                memberList
            }
        }
        .navigationTitle(String(localized: "community.members.title", defaultValue: "Members", bundle: .module))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                if viewModel.canInvite {
                    Button {
                        if let onInvite {
                            onInvite()
                        } else {
                            showInviteSheet = true
                        }
                    } label: {
                        Image(systemName: "person.badge.plus")
                            .foregroundStyle(MeeshyColors.indigo500)
                    }
                    .accessibilityLabel(String(localized: "community.detail.action.invite", bundle: .module))
                }
            }
        }
        .refreshable { await viewModel.refresh() }
        .task { await viewModel.loadIfNeeded() }
        .sheet(isPresented: $showInviteSheet) {
            inviteSheet()
                .onDisappear { Task { await viewModel.refresh() } }
        }
        .confirmationDialog(
            rejecting.map(rejectTitle) ?? "",
            isPresented: Binding(get: { rejecting != nil }, set: { if !$0 { rejecting = nil } }),
            titleVisibility: .visible,
            presenting: rejecting
        ) { request in
            Button(String(localized: "community.members.requests.reject", defaultValue: "Refuser", bundle: .module), role: .destructive) {
                Task { await viewModel.decide(request, .reject) }
            }
        } message: { request in
            Text(String(format: String(localized: "community.members.requests.reject.confirm.body", defaultValue: "%@ ne pourra pas redemander avant sept jours.", bundle: .module), request.name))
        }
    }

    private func rejectTitle(_ request: APICommunityJoinRequest) -> String {
        String(format: String(localized: "community.members.requests.rejectLabel", defaultValue: "Refuser la demande de %@", bundle: .module), request.name)
    }

    @ViewBuilder
    private var joinRequestNotice: some View {
        if let notice = viewModel.joinRequestNotice {
            Text(noticeText(notice))
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
                .foregroundStyle(notice == .failed ? MeeshyColors.error : theme.textSecondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, MeeshySpacing.lg)
                .padding(.vertical, MeeshySpacing.sm)
                .accessibilityAddTraits(.updatesFrequently)
        }
    }

    private func noticeText(_ notice: CommunityJoinRequestNotice) -> String {
        switch notice {
        case .accepted(let name):
            return String(format: String(localized: "community.members.requests.accepted", defaultValue: "%@ fait désormais partie de la communauté.", bundle: .module), name)
        case .gone:
            return String(localized: "community.members.requests.gone", defaultValue: "Cette demande a déjà été traitée.", bundle: .module)
        case .failed:
            return String(localized: "community.members.requests.failed", defaultValue: "La décision n’est pas passée. Réessayez.", bundle: .module)
        }
    }

    private var memberList: some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                joinRequestNotice

                if !viewModel.joinRequests.isEmpty {
                    CommunityJoinRequestsSection(
                        requests: viewModel.joinRequests,
                        hasMore: viewModel.hasMoreJoinRequests,
                        busy: viewModel.decidingJoinRequestId != nil,
                        onAccept: { request in Task { await viewModel.decide(request, .accept) } },
                        onReject: { request in rejecting = request },
                        onMore: { Task { await viewModel.loadMoreJoinRequests() } }
                    )
                }

                ForEach(viewModel.sections) { section in
                    Section {
                        ForEach(section.members) { member in
                            MemberRow(
                                member: member,
                                actions: viewModel.memberActions(for: member),
                                notice: viewModel.memberNotice?.memberId == member.id ? viewModel.memberNotice?.kind : nil,
                                onRoleChange: { newRole in
                                    Task { await viewModel.updateRole(memberId: member.id, role: newRole) }
                                },
                                onRemove: {
                                    Task { await viewModel.removeMember(userId: member.userId) }
                                }
                            )

                            if member.id != section.members.last?.id {
                                Divider().padding(.leading, 68)
                            }
                        }
                    } header: {
                        sectionHeader(role: section.role, count: section.members.count)
                    }
                }

                if viewModel.hasMore {
                    ProgressView()
                        .tint(MeeshyColors.indigo500)
                        .padding()
                        .task { await viewModel.loadMore() }
                }
            }
        }
    }

    private func sectionHeader(role: MemberRole, count: Int) -> some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            Image(systemName: role.icon)
                .font(.system(size: MeeshyIconSize.xxs))
            Text(role.sectionTitle)
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .bold, design: .rounded))
            Text("\(count)")
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
                .foregroundStyle(theme.textMuted)
        }
        .foregroundStyle(theme.textSecondary)
        .textCase(.uppercase)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.sm)
        .background(theme.backgroundSecondary.opacity(0.3))
    }
}

// MARK: - Member Row

struct MemberRow: View {
    let member: APICommunityMember
    let actions: CommunityMemberActions
    var notice: CommunityMemberNotice.Kind? = nil
    var onRoleChange: ((MemberRole) -> Void)? = nil
    var onRemove: (() -> Void)? = nil

    @Environment(\.colorScheme) private var colorScheme
    private var theme: ThemePalette { ThemePalette(colorScheme: colorScheme) }

    private var user: APICommunityUser? { member.user }
    private var displayName: String { user?.name ?? String(localized: "community.members.unknownUser", defaultValue: "Unknown", bundle: .module) }
    private var accentColor: String { DynamicColorGenerator.colorForName(displayName) }

    var body: some View {
        HStack(spacing: MeeshySpacing.md) {
            MeeshyAvatar(
                name: displayName,
                context: .userListItem,
                accentColor: accentColor,
                avatarURL: user?.avatar,
                presenceState: UserPresence(isOnline: user?.isOnline ?? false).state,
                ring: user?.avatarRing
            )

            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(displayName)
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold, design: .rounded))
                    .foregroundStyle(theme.textPrimary)
                    .lineLimit(1)

                HStack(spacing: MeeshySpacing.xs) {
                    Image(systemName: member.communityRole.icon)
                        .meeshyScaledFont(MeeshyIconSize.xxs)
                    Text(member.communityRole.displayName)
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
                }
                .foregroundStyle(roleColor)

                if let notice {
                    Text(Self.text(of: notice))
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
                        .foregroundStyle(notice == .offline ? theme.textSecondary : MeeshyColors.error)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.updatesFrequently)
                }
            }

            Spacer()

            if !actions.isEmpty {
                Menu {
                    ForEach(actions.assignableRoles, id: \.self) { role in
                        Button {
                            onRoleChange?(role)
                        } label: {
                            Label(role.displayName, systemImage: role.icon)
                        }
                    }

                    if actions.canRemove {
                        if !actions.assignableRoles.isEmpty { Divider() }

                        Button(role: .destructive) {
                            onRemove?()
                        } label: {
                            Label(String(localized: "community.members.remove", defaultValue: "Remove", bundle: .module), systemImage: "person.badge.minus")
                        }
                    }
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.system(size: MeeshyIconSize.sm, weight: .semibold))
                        .foregroundStyle(theme.textMuted)
                        .frame(width: MeeshyControlSize.compact, height: MeeshyControlSize.compact)
                        .contentShape(Circle())
                        .meeshyTapTarget()
                        .padding(-MeeshyTapTarget.inset(forVisualSide: MeeshyControlSize.compact))
                }
            }
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.smPlus)
    }

    static func text(of notice: CommunityMemberNotice.Kind) -> String {
        switch notice {
        case .refused:
            return String(localized: "community.members.gesture.refused", defaultValue: "Seul un administrateur peut gérer les membres.", bundle: .module)
        case .offline:
            return String(localized: "community.members.gesture.offline", defaultValue: "Hors ligne.", bundle: .module)
        case .failed:
            return String(localized: "community.members.gesture.failed", defaultValue: "Échec. Réessayez.", bundle: .module)
        }
    }

    private var roleColor: Color {
        switch member.communityRole {
        case .creator: return MeeshyColors.warning
        case .admin: return MeeshyColors.error
        case .moderator: return MeeshyColors.indigo500
        case .member: return theme.textMuted
        }
    }
}
