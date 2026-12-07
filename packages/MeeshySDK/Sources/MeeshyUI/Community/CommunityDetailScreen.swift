import SwiftUI
import Combine
import MeeshySDK

public struct CommunityDetailScreen<ViewModel: CommunityDetailModeling, Settings: View, AddChannel: View, PostsTab: View>: View {
    @ObservedObject private var viewModel: ViewModel
    @Environment(\.colorScheme) private var colorScheme
    private var theme: ThemePalette { ThemePalette(colorScheme: colorScheme) }
    @Environment(\.dismiss) private var dismiss

    public var onSelectConversation: ((APIConversation) -> Void)? = nil
    public var onOpenSettings: ((MeeshyCommunity) -> Void)? = nil
    public var onOpenMembers: ((String) -> Void)? = nil
    public var onInvite: ((String) -> Void)? = nil
    public var onDismiss: (() -> Void)? = nil

    private let settingsSheet: (MeeshyCommunity, CommunitySettingsActions) -> Settings
    private let addChannelSheet: (@escaping () -> Void) -> AddChannel
    /// L'onglet « Publications », fourni par l'hôte (#16878) : la carte du fil
    /// et ses gestes vivent dans l'app, le SDK ne fait que lui donner sa place.
    private let postsTab: () -> PostsTab

    @State private var showLeaveConfirm = false
    @State private var showAddChannel = false
    @State private var showSettings = false
    @State private var isLeaving = false
    @State private var localColor: String? = nil
    @State private var localEmoji: String? = nil
    @State private var selectedTab: Int = 0 // 0: conversations, 1: publications

    public init(viewModel: ViewModel,
                onSelectConversation: ((APIConversation) -> Void)? = nil,
                onOpenSettings: ((MeeshyCommunity) -> Void)? = nil,
                onOpenMembers: ((String) -> Void)? = nil,
                onInvite: ((String) -> Void)? = nil,
                onDismiss: (() -> Void)? = nil,
                @ViewBuilder settingsSheet: @escaping (MeeshyCommunity, CommunitySettingsActions) -> Settings,
                @ViewBuilder addChannelSheet: @escaping (@escaping () -> Void) -> AddChannel,
                @ViewBuilder postsTab: @escaping () -> PostsTab) {
        self.viewModel = viewModel
        self.onSelectConversation = onSelectConversation
        self.onOpenSettings = onOpenSettings
        self.onOpenMembers = onOpenMembers
        self.onInvite = onInvite
        self.onDismiss = onDismiss
        self.settingsSheet = settingsSheet
        self.addChannelSheet = addChannelSheet
        self.postsTab = postsTab
    }

    public var body: some View {
        ZStack(alignment: .top) {
            theme.backgroundPrimary.ignoresSafeArea()
            mainContent
        }
        .task {
            await viewModel.load()
            refreshLocalAppearance(communityId: viewModel.communityId)
        }
        .alert(String(localized: "community.detail.leave.confirm.title", defaultValue: "Quitter la communauté ?", bundle: .module), isPresented: $showLeaveConfirm) {
            Button(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .module), role: .cancel) {}
            Button(String(localized: "community.detail.leave.button", defaultValue: "Quitter", bundle: .module), role: .destructive) {
                Task {
                    isLeaving = true
                    await viewModel.leaveCommunity()
                    isLeaving = false
                    dismissHost()
                }
            }
        } message: {
            Text(CommunityLeaveCopy.detailMessage(keepsConversations: viewModel.community.map(CommunityLeaveCopy.keepsConversations(of:)) ?? false))
        }
        .sheet(isPresented: $showAddChannel) {
            addChannelSheet { Task { await viewModel.load() } }
        }
        .sheet(isPresented: $showSettings) {
            if let community = viewModel.community {
                settingsSheet(community, settingsActions(for: community))
            }
        }
    }

    @ViewBuilder
    private var mainContent: some View {
        if viewModel.isLoading && viewModel.community == nil {
            ProgressView()
                .tint(MeeshyColors.brandPrimary)
        } else if let community = viewModel.community {
            loadedContent(community)
        } else if let failure = viewModel.loadFailure {
            loadFailureState(failure)
        }
    }

    /// #7816 — la cause, dans la langue du lecteur ; « Réessayer » seulement
    /// là où réessayer peut aboutir, sinon le retour.
    private func loadFailureState(_ failure: CommunityLoadFailure) -> some View {
        EmptyStateView(
            icon: failure.symbolName,
            title: failure.title,
            subtitle: failure.message ?? "",
            actionLabel: failure.actionLabel,
            onAction: {
                if failure.offersRetry {
                    Task { await viewModel.load() }
                } else {
                    dismissHost()
                }
            }
        )
    }

    @ViewBuilder
    private func loadedContent(_ community: MeeshyCommunity) -> some View {
        ScrollView {
            VStack(spacing: 0) {
                headerSection(community)
                statsSection(community)
                actionsSection(community)

                Picker(String(localized: "community.detail.tab.a11y", defaultValue: "Contenu de la communauté", bundle: .module), selection: $selectedTab) {
                    Text(String(localized: "community.detail.tab.channels", defaultValue: "Conversations", bundle: .module)).tag(0)
                    Text(String(localized: "community.detail.tab.feed", defaultValue: "Publications", bundle: .module)).tag(1)
                }
                .pickerStyle(.segmented)
                .padding(.horizontal, MeeshySpacing.lg)
                .padding(.vertical, MeeshySpacing.sm)

                if selectedTab == 0 {
                    conversationsSection
                } else {
                    postsTab()
                }
            }
        }

        // Navigation header flottant par-dessus la bannière
        navigationHeader(community)
            .padding(.top, MeeshySpacing.sm)
    }

    private func settingsActions(for community: MeeshyCommunity) -> CommunitySettingsActions {
        CommunitySettingsActions(
            onUpdated: { _ in
                showSettings = false
                refreshLocalAppearance(communityId: community.id)
                Task { await viewModel.load() }
            },
            onDeleted: {
                showSettings = false
                dismissHost()
            },
            onLeft: {
                showSettings = false
                dismissHost()
            }
        )
    }

    private func refreshLocalAppearance(communityId: String) {
        let appearance = CommunityLocalAppearance.read(communityId: communityId)
        localColor = appearance.color
        localEmoji = appearance.emoji
    }

    private func dismissHost() {
        if let onDismiss {
            onDismiss()
        } else {
            dismiss()
        }
    }

    // MARK: - Navigation Header (flottant)

    @ViewBuilder
    private func navigationHeader(_ community: MeeshyCommunity) -> some View {
        HStack {
            Button {
                if let onDismiss {
                    onDismiss()
                } else {
                    dismiss()
                }
            } label: {
                Image(systemName: "chevron.backward")
                    .font(.system(size: MeeshyIconSize.md, weight: .semibold))
                    .foregroundStyle(Color.white)
                    .frame(width: MeeshyControlSize.regular, height: MeeshyControlSize.regular)
                    .background(Color.black.opacity(0.35))
                    .clipShape(Circle())
                    .meeshyTapTarget()
            }
            .accessibilityLabel(String(localized: "common.back", bundle: .module))

            Spacer()

            if viewModel.isAdmin {
                Menu {
                    if viewModel.isCreator {
                        Button {
                            showSettings = true
                        } label: {
                            Label(String(localized: "community.detail.menu.settings", defaultValue: "Réglages", bundle: .module), systemImage: "gearshape.fill")
                        }
                    }

                    if !viewModel.isCreator {
                        Button(role: .destructive) {
                            showLeaveConfirm = true
                        } label: {
                            Label(String(localized: "community.detail.menu.leave", defaultValue: "Quitter", bundle: .module), systemImage: "rectangle.portrait.and.arrow.right")
                        }
                    }
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.system(size: MeeshyIconSize.md, weight: .semibold))
                        .foregroundStyle(Color.white)
                        .frame(width: MeeshyControlSize.regular, height: MeeshyControlSize.regular)
                        .background(Color.black.opacity(0.35))
                        .clipShape(Circle())
                        .meeshyTapTarget()
                }
            } else {
                Button {
                    HapticFeedback.light()
                    // Reagir a la communaute
                } label: {
                    Image(systemName: "heart.fill")
                        .font(.system(size: MeeshyIconSize.md, weight: .semibold))
                        .foregroundStyle(Color.white)
                        .frame(width: MeeshyControlSize.regular, height: MeeshyControlSize.regular)
                        .background(Color.black.opacity(0.35))
                        .clipShape(Circle())
                        .meeshyTapTarget()
                }
                .accessibilityLabel(String(localized: "community.react.a11y", bundle: .module))
            }
        }
        .padding(.horizontal, MeeshySpacing.lg - MeeshyTapTarget.inset(forVisualSide: MeeshyControlSize.regular))
        .padding(.top, MeeshySpacing.xs - MeeshyTapTarget.inset(forVisualSide: MeeshyControlSize.regular))
    }

    // MARK: - Header (bannière + avatar + infos)

    @ViewBuilder
    private func headerSection(_ community: MeeshyCommunity) -> some View {
        let color = localColor ?? (community.color.isEmpty ? DynamicColorGenerator.colorForName(community.name) : community.color)

        VStack(spacing: 0) {
            // Bannière
            ZStack(alignment: .bottomLeading) {
                bannerView(community, color: color)
                    .overlay {
                        if let localEmoji {
                            CommunityEmojiMark(emoji: localEmoji)
                        }
                    }
                    // Gradient overlay en bas pour lisibilité du header
                    .overlay {
                        LinearGradient(
                            colors: [.clear, Color.black.opacity(0.3)],
                            startPoint: .top,
                            endPoint: .bottom
                        )
                    }

                // Avatar overlapping
                communityAvatar(community, color: color)
                    .padding(.leading, MeeshySpacing.lg)
                    .offset(y: CommunityHeaderAvatar.overhang)
            }

            // Infos communauté
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: MeeshySpacing.xsPlus) {
                    Text(community.name)
                        .font(MeeshyFont.relative(MeeshyFont.titleSize, weight: .bold, design: .rounded))
                        .foregroundStyle(theme.textPrimary)

                    if let desc = community.description, !desc.isEmpty {
                        Text(desc)
                            .font(MeeshyFont.relative(MeeshyFont.subheadSize, design: .rounded))
                            .foregroundStyle(theme.textSecondary)
                            .lineLimit(2)
                    }
                }
                .padding(.top, CommunityHeaderAvatar.overhang + MeeshySpacing.sm)

                Spacer()

                HStack(spacing: MeeshySpacing.xs) {
                    Image(systemName: community.isPrivate ? "lock.fill" : "globe")
                        .font(.system(size: MeeshyIconSize.xxs))
                    Text(community.isPrivate ? String(localized: "community.privacy.private", defaultValue: "Privée", bundle: .module) : String(localized: "community.privacy.public", defaultValue: "Publique", bundle: .module))
                        .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .medium))
                }
                .foregroundStyle(theme.textMuted)
                .padding(.horizontal, MeeshySpacing.md)
                .padding(.vertical, MeeshySpacing.xs)
                .background(theme.backgroundSecondary)
                .clipShape(Capsule())
                .padding(.top, CommunityHeaderAvatar.overhang + MeeshySpacing.sm)
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.bottom, MeeshySpacing.lg)
        }
    }

    private func bannerView(_ community: MeeshyCommunity, color: String) -> some View {
        // 3-tier cached banner — same component as the community cards, so a
        // banner already fetched for the carousel/list is reused here instead
        // of re-downloading. Falls back to the derived-colour gradient when
        // no banner is set.
        CachedBannerImage(
            urlString: community.banner,
            fallbackColor: color,
            surface: .card
        )
    }

    @ViewBuilder
    private func communityAvatar(_ community: MeeshyCommunity, color: String) -> some View {
        MeeshyAvatar(
            name: community.name,
            context: .custom(CommunityHeaderAvatar.footprint),
            kind: .entity,
            accentColor: color,
            avatarURL: community.avatar
        )
        .overlay(
            RoundedRectangle(cornerRadius: MeeshyRadius.lgPlus)
                .stroke(theme.backgroundPrimary, lineWidth: 3)
        )
    }

    // MARK: - Stats

    @ViewBuilder
    private func statsSection(_ community: MeeshyCommunity) -> some View {
        VStack(spacing: MeeshySpacing.sm) {
            HStack(spacing: 0) {
                statItem(value: "\(community.memberCount)", label: String(localized: "community.detail.stats.members", defaultValue: "Members", bundle: .module), icon: "person.2.fill")
                Divider().frame(height: 30)
                statItem(value: "\(community.conversationCount)", label: String(localized: "community.detail.stats.channels", defaultValue: "Channels", bundle: .module), icon: "bubble.left.and.bubble.right.fill")
            }
            if let online = community.onlineMemberCount, online > 0 {
                onlineLine(count: online)
            }
        }
        .padding(.vertical, MeeshySpacing.md)
        .background(theme.backgroundSecondary.opacity(0.5))
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        .padding(.horizontal, MeeshySpacing.lg)
    }

    /// « N en ligne » (#18014) — un agrégat, jamais une liste : la co-appartenance ne révèle la présence de personne.
    private func onlineLine(count: Int) -> some View {
        HStack(spacing: MeeshySpacing.xs) {
            Circle()
                .fill(MeeshyColors.brandPrimary)
                .frame(width: 8, height: 8)
                .accessibilityHidden(true)
            Text(String(format: String(localized: "community.online", defaultValue: "%lld online", bundle: .module), count))
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
                .foregroundStyle(theme.textSecondary)
        }
        .accessibilityElement(children: .combine)
    }

    private func statItem(value: String, label: String, icon: String) -> some View {
        VStack(spacing: MeeshySpacing.xs) {
            HStack(spacing: MeeshySpacing.xs) {
                Image(systemName: icon)
                    .font(.system(size: MeeshyIconSize.xs))
                    .foregroundStyle(MeeshyColors.brandPrimary)
                Text(value)
                    .meeshyScaledFont(MeeshyFont.subtitleSize, weight: .bold, design: .rounded)
                    .foregroundStyle(theme.textPrimary)
            }
            Text(label)
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
                .foregroundStyle(theme.textSecondary)
        }
        .frame(maxWidth: .infinity)
    }

    // MARK: - Actions

    @ViewBuilder
    private func actionsSection(_ community: MeeshyCommunity) -> some View {
        VStack(spacing: MeeshySpacing.md) {
            HStack(spacing: MeeshySpacing.md) {
                actionButton(icon: "person.2.fill", title: String(localized: "community.detail.action.members", defaultValue: "Membres", bundle: .module)) {
                    onOpenMembers?(community.id)
                }

                if viewModel.isMember {
                    actionButton(icon: "person.badge.plus", title: String(localized: "community.detail.action.invite", defaultValue: "Inviter", bundle: .module)) {
                        onInvite?(community.id)
                    }
                }

                if viewModel.isAdmin {
                    actionButton(icon: "plus.bubble.fill", title: String(localized: "community.detail.action.channel", defaultValue: "Channel", bundle: .module)) {
                        showAddChannel = true
                    }
                }
                if viewModel.isCreator {
                    actionButton(icon: "gearshape.fill", title: String(localized: "community.detail.action.settings", defaultValue: "Réglages", bundle: .module)) {
                        showSettings = true
                    }
                } else if !viewModel.isMember {
                    joinAction
                }
            }

            if !viewModel.isMember, let notice = joinNotice {
                Text(notice.text)
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .regular, design: .rounded))
                    .foregroundStyle(notice.isRefusal ? MeeshyColors.error : theme.textSecondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                    .accessibilityIdentifier("community.join.notice")
            }

            if viewModel.isMember && !viewModel.isCreator {
                Button {
                    showLeaveConfirm = true
                } label: {
                    HStack(spacing: MeeshySpacing.xsPlus) {
                        Image(systemName: "rectangle.portrait.and.arrow.right")
                        Text(String(localized: "community.detail.leave.label", defaultValue: "Quitter la communauté", bundle: .module))
                    }
                    .font(.system(size: 14, weight: .medium, design: .rounded))
                    .foregroundStyle(MeeshyColors.error)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, MeeshySpacing.smPlus)
                    .background(MeeshyColors.error.opacity(0.1))
                    .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
                }
            }
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.lg)
    }

    /// Une communauté qui valide chaque entrée (#19869) se DEMANDE ; la demande
    /// envoyée est un statut, pas un bouton — rien à toucher tant qu'on attend.
    @ViewBuilder
    private var joinAction: some View {
        if viewModel.joinRequestPending {
            VStack(spacing: MeeshySpacing.xsPlus) {
                Image(systemName: "clock")
                    .font(MeeshyFont.relative(MeeshyIconSize.lg, weight: .regular, design: .rounded))
                    .foregroundStyle(theme.textSecondary)
                Text(String(localized: "community.join.requested", defaultValue: "Demande envoyée", bundle: .module))
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium, design: .rounded))
                    .foregroundStyle(theme.textSecondary)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, MeeshySpacing.md)
            .background(theme.backgroundSecondary.opacity(0.5))
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("community.join.requested")
        } else if declinedUntil != nil {
            VStack(spacing: MeeshySpacing.xsPlus) {
                Image(systemName: "xmark.circle")
                    .font(MeeshyFont.relative(MeeshyIconSize.lg, weight: .regular, design: .rounded))
                    .foregroundStyle(theme.textSecondary)
                Text(String(localized: "community.join.declined", defaultValue: "Demande refusée", bundle: .module))
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium, design: .rounded))
                    .foregroundStyle(theme.textSecondary)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, MeeshySpacing.md)
            .background(theme.backgroundSecondary.opacity(0.5))
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("community.join.declined")
        } else {
            actionButton(
                icon: viewModel.requiresJoinApproval ? "person.crop.circle.badge.questionmark" : "arrow.forward.circle.fill",
                title: viewModel.requiresJoinApproval
                    ? String(localized: "community.join.request", defaultValue: "Demander à rejoindre", bundle: .module)
                    : String(localized: "community.detail.action.join", defaultValue: "Rejoindre", bundle: .module)
            ) {
                Task { await viewModel.joinCommunity() }
            }
        }
    }

    /// Le refus tient jusqu'à la date servie (#19948), relue à chaque rendu :
    /// la date passée, l'écran offre de nouveau de demander.
    private var declinedUntil: Date? {
        guard !viewModel.joinRequestPending, let until = viewModel.joinDeclinedUntil, until > Date() else { return nil }
        return until
    }

    /// « Vous pourrez en refaire une à partir du 27 novembre à 10:00. » — la
    /// date dans la langue et le calendrier du lecteur.
    static func declinedUntilText(until: Date, locale: Locale = .current) -> String {
        let date = until.formatted(.dateTime.day().month(.wide).hour().minute().locale(locale))
        return String(localized: "community.join.declined.until", defaultValue: "Vous pourrez en refaire une à partir du \(date).", bundle: .module)
    }

    /// Mêmes mots que la fiche du lien (`communityLink.sheet.joinLinkPaused`).
    static var linkPausedText: String {
        String(localized: "community.join.linkPaused", defaultValue: "Les arrivées par ce lien sont suspendues.", bundle: .module)
    }

    private var joinNotice: (text: String, isRefusal: Bool)? {
        if let until = declinedUntil {
            return (Self.declinedUntilText(until: until), true)
        }
        if viewModel.joinRefusal == .cooldown {
            return (String(localized: "community.join.cooldown", defaultValue: "Votre dernière demande a été refusée : réessayez 7 jours après ce refus.", bundle: .module), true)
        }
        if viewModel.joinRefusal == .linkPaused || viewModel.linkArrivalPaused {
            return (Self.linkPausedText, true)
        }
        if viewModel.joinRequestPending {
            return (String(localized: "community.join.requested.waiting", defaultValue: "Un administrateur ou un modérateur doit l’accepter.", bundle: .module), false)
        }
        return nil
    }

    private func actionButton(icon: String, title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: MeeshySpacing.xsPlus) {
                Image(systemName: icon)
                    .font(.system(size: MeeshyIconSize.lg))
                    .foregroundStyle(MeeshyColors.brandPrimary)
                Text(title)
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium, design: .rounded))
                    .foregroundStyle(theme.textSecondary)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, MeeshySpacing.md)
            .background(theme.backgroundSecondary.opacity(0.5))
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        }
    }

    // MARK: - Conversations

    @ViewBuilder
    private var conversationsSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            if viewModel.conversations.isEmpty && !viewModel.isLoading {
                EmptyStateView(
                    icon: "bubble.left.and.bubble.right",
                    title: String(localized: "community.detail.channels.empty.title", defaultValue: "Aucune conversation pour l’instant", bundle: .module),
                    actionLabel: String(localized: "community.detail.channels.empty.action", defaultValue: "Créer une conversation", bundle: .module),
                    onAction: { showAddChannel = true }
                )
                .frame(height: 200)
            } else {
                LazyVStack(spacing: 0) {
                    ForEach(viewModel.conversations, id: \.id) { conversation in
                        Button { onSelectConversation?(conversation) } label: {
                            conversationRow(conversation)
                        }
                        .buttonStyle(MeeshyPointerPlainButtonStyle(shape: .rectangle))

                        if conversation.id != viewModel.conversations.last?.id {
                            Divider().padding(.leading, 60)
                        }
                    }
                }
            }
        }
        .padding(.top, MeeshySpacing.sm)
    }

    private func conversationRow(_ conversation: APIConversation) -> some View {
        HStack(spacing: MeeshySpacing.md) {
            Image(systemName: "number")
                .font(.system(size: MeeshyIconSize.md, weight: .semibold))
                .foregroundStyle(MeeshyColors.brandPrimary)
                .frame(width: MeeshyControlSize.regular, height: MeeshyControlSize.regular)
                .background(MeeshyColors.brandPrimary.opacity(0.1))
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))

            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(viewModel.conversationTitles[conversation.id] ?? String(localized: "community.detail.channel.fallbackName", defaultValue: "Channel", bundle: .module))
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold, design: .rounded))
                    .foregroundStyle(theme.textPrimary)
                    .lineLimit(1)

                if let desc = conversation.description, !desc.isEmpty {
                    Text(desc)
                        .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .regular))
                        .foregroundStyle(theme.textSecondary)
                        .lineLimit(1)
                }
            }

            Spacer()

            if let count = conversation.memberCount {
                Text("\(count)")
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
                    .foregroundStyle(theme.textMuted)
            }
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.smPlus)
        .contentShape(Rectangle())
    }
}

// MARK: - L'avatar sur la bannière

/// L'avatar d'une communauté sur son en-tête : son empreinte, de combien il mord sur la bannière (la loi), et ce qui
/// en dépasse sous elle — d'où le retrait du texte qui suit.
nonisolated enum CommunityHeaderAvatar {
    static let footprint: CGFloat = 72
    static var overlap: CGFloat { EntityBannerLayout.avatarOverlap(footprint: footprint) }
    static var overhang: CGFloat { footprint - overlap }
}
