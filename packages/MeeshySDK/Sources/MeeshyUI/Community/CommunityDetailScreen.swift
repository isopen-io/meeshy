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
    /// « Signaler la communauté » (#21974) : l'hôte présente la feuille des motifs.
    public var onReport: (() -> Void)? = nil
    /// L'action que l'hôte ajoute au menu pour la communauté lue ; `nil` : aucune.
    public var hostAction: (MeeshyCommunity) -> CommunityHostAction? = { _ in nil }

    private let settingsSheet: (MeeshyCommunity, CommunitySettingsActions) -> Settings
    private let addChannelSheet: (@escaping () -> Void) -> AddChannel
    /// L'onglet « Publications », fourni par l'hôte (#16878) : la carte du fil
    /// et ses gestes vivent dans l'app, le SDK ne fait que lui donner sa place.
    private let postsTab: () -> PostsTab

    @State private var showLeaveConfirm = false
    @State private var showAddChannel = false
    @State private var showSettings = false
    @State private var localColor: String? = nil
    @State private var localEmoji: String? = nil
    @State private var selectedTab: Int = 0 // 0: conversations, 1: publications

    public init(viewModel: ViewModel,
                onSelectConversation: ((APIConversation) -> Void)? = nil,
                onOpenSettings: ((MeeshyCommunity) -> Void)? = nil,
                onOpenMembers: ((String) -> Void)? = nil,
                onInvite: ((String) -> Void)? = nil,
                onDismiss: (() -> Void)? = nil,
                onReport: (() -> Void)? = nil,
                hostAction: @escaping (MeeshyCommunity) -> CommunityHostAction? = { _ in nil },
                @ViewBuilder settingsSheet: @escaping (MeeshyCommunity, CommunitySettingsActions) -> Settings,
                @ViewBuilder addChannelSheet: @escaping (@escaping () -> Void) -> AddChannel,
                @ViewBuilder postsTab: @escaping () -> PostsTab) {
        self.viewModel = viewModel
        self.onSelectConversation = onSelectConversation
        self.onOpenSettings = onOpenSettings
        self.onOpenMembers = onOpenMembers
        self.onInvite = onInvite
        self.onDismiss = onDismiss
        self.onReport = onReport
        self.hostAction = hostAction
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
                    guard await viewModel.leaveCommunity() == .left else { return }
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

    private var phase: CommunityDetailPhase {
        CommunityDetailPhase.of(
            isLoading: viewModel.isLoading,
            hasCommunity: viewModel.community != nil,
            hasFailure: viewModel.loadFailure != nil
        )
    }

    private var mainContent: some View {
        ZStack(alignment: .top) {
            switch phase {
            case .loading:
                ProgressView()
                    .tint(MeeshyColors.brandPrimary)
                    .meeshyTransition(.opacity)
            case .loaded:
                if let community = viewModel.community {
                    loadedContent(community)
                        .meeshyTransition(.opacity)
                }
            case .failed:
                if let failure = viewModel.loadFailure {
                    loadFailureState(failure)
                        .meeshyTransition(.opacity)
                }
            }
        }
        .meeshyMotion(.rise, value: phase)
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

                Group {
                    if selectedTab == 0 {
                        conversationsSection
                            .meeshyTransition(.opacity)
                    } else {
                        postsTab()
                            .meeshyTransition(.opacity)
                    }
                }
                .meeshyMotion(.travel, value: selectedTab)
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
        let hostAction = self.hostAction(community)
        let menuEntries = self.menuEntries(hasHostAction: hostAction != nil)
        HStack {
            MeeshyGlassButton(
                systemImage: "chevron.backward",
                label: String(localized: "common.back", bundle: .module),
                size: .s36,
                tone: .deep
            ) {
                if let onDismiss {
                    onDismiss()
                } else {
                    dismiss()
                }
            }

            Spacer()

            if !menuEntries.isEmpty {
                Menu {
                    ForEach(menuEntries, id: \.self) { entry in
                        menuButton(entry, hostAction: hostAction)
                    }
                } label: {
                    MeeshyGlassButtonFace(systemImage: "ellipsis", size: .s36, tone: .deep)
                        .contentShape(Rectangle().inset(by: -MeeshyGlassButtonSize.s36.hitSlack))
                }
                .accessibilityLabel(String(localized: "community.menu.more", defaultValue: "Plus", bundle: .module))
            }
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.xs)
    }

    /// Ce que le menu « … » offre à ce lecteur (#21974) : Réglages au créateur,
    /// Quitter à un membre qui ne l'a pas créée, Signaler à tout lecteur sauf le créateur.
    private func menuEntries(hasHostAction: Bool) -> [CommunityDetailMenuEntry] {
        CommunityDetailMenuEntry.entries(
            isCreator: viewModel.isCreator,
            isMember: viewModel.isMember,
            mayReport: viewModel.mayReport && onReport != nil,
            hasHostAction: hasHostAction
        )
    }

    @ViewBuilder
    private func menuButton(_ entry: CommunityDetailMenuEntry, hostAction: CommunityHostAction?) -> some View {
        switch entry {
        case .settings:
            Button {
                showSettings = true
            } label: {
                Label(String(localized: "community.detail.menu.settings", defaultValue: "Réglages", bundle: .module), systemImage: "gearshape.fill")
            }
        case .host:
            if let hostAction {
                Button(action: hostAction.perform) { Label(hostAction.title, systemImage: hostAction.systemImage) }
            }
        case .leave:
            Button(role: .destructive) {
                showLeaveConfirm = true
            } label: {
                Label(String(localized: "community.detail.menu.leave", defaultValue: "Quitter", bundle: .module), systemImage: "rectangle.portrait.and.arrow.right")
            }
        case .report:
            Button(role: .destructive) {
                onReport?()
            } label: {
                Label(String(localized: "community.report.menu", defaultValue: "Signaler la communauté", bundle: .module), systemImage: "flag")
            }
        }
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
        .avatarCutout(theme.backgroundPrimary, width: 1.5,
                      shape: RoundedRectangle(cornerRadius: MeeshyRadius.lgPlus))
    }

    // MARK: - Stats

    @ViewBuilder
    private func statsSection(_ community: MeeshyCommunity) -> some View {
        VStack(spacing: MeeshySpacing.sm) {
            HStack(spacing: 0) {
                membersStat(community)
                Divider().frame(height: 30)
                statItem(value: CommunityDetailCounts.statValue(community.conversationCount), label: String(localized: "community.detail.stats.channels", defaultValue: "Conversations", bundle: .module), icon: "bubble.left.and.bubble.right.fill")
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
            Text(CommunityDetailCounts.onlineText(count))
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
                .foregroundStyle(theme.textSecondary)
        }
        .accessibilityElement(children: .combine)
    }

    /// La statistique EST l'entrée vers les membres : la tuile « Membres » qui la
    /// doublait (même icône, même mot) est partie (#21859).
    private func membersStat(_ community: MeeshyCommunity) -> some View {
        let label = String(localized: "community.detail.stats.members", defaultValue: "Membres", bundle: .module)
        return Button {
            onOpenMembers?(community.id)
        } label: {
            statItem(value: CommunityDetailCounts.statValue(community.memberCount), label: label, icon: "person.2.fill")
                .contentShape(Rectangle())
        }
        .buttonStyle(MeeshyPointerPlainButtonStyle(shape: .rectangle))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityValue(community.memberCount.formatted())
        .accessibilityAddTraits(.isButton)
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
            // Les gestes du membre en tuiles du kit (K40) ; « Rejoindre » reste hors de la grille.
            if viewModel.canInvite || (viewModel.isAdmin && !viewModel.conversations.isEmpty) || viewModel.isCreator {
                MeeshyActionGrid {
                    if viewModel.canInvite {
                        MeeshyLabeledAction(title: String(localized: "community.detail.action.invite", defaultValue: "Inviter", bundle: .module),
                                            systemImage: "person.badge.plus", tint: MeeshyColors.brandPrimary,
                                            action: { onInvite?(community.id) })
                    }
                    if viewModel.isAdmin && !viewModel.conversations.isEmpty {
                        MeeshyLabeledAction(title: String(localized: "community.detail.action.channel", defaultValue: "Conversation", bundle: .module),
                                            systemImage: "plus.bubble.fill", tint: MeeshyColors.brandPrimary,
                                            action: { showAddChannel = true })
                    }
                    if viewModel.isCreator {
                        MeeshyLabeledAction(title: String(localized: "community.detail.action.settings", defaultValue: "Réglages", bundle: .module),
                                            systemImage: "gearshape.fill", tint: MeeshyColors.brandPrimary,
                                            action: { showSettings = true })
                    }
                }
            }
            if !viewModel.isCreator && !viewModel.isMember {
                joinAction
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
                .disabled(viewModel.isLeaving)

                if let failure = viewModel.leaveFailure.flatMap(CommunityLeaveCopy.failureText) {
                    Text(failure)
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .regular, design: .rounded))
                        .foregroundStyle(MeeshyColors.error)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity)
                        .accessibilityIdentifier("community.leave.failure")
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
            MeeshyButton(
                viewModel.requiresJoinApproval
                    ? String(localized: "community.join.request", defaultValue: "Demander à rejoindre", bundle: .module)
                    : String(localized: "community.detail.action.join", defaultValue: "Rejoindre", bundle: .module),
                systemImage: viewModel.requiresJoinApproval ? "person.crop.circle.badge.questionmark" : "arrow.forward.circle.fill",
                kind: .primary,
                width: .fill,
                isPending: viewModel.isJoining,
                action: { Task { await viewModel.joinCommunity() } }
            )
            .disabled(viewModel.isJoining)
            .accessibilityIdentifier("community.join.action")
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
        if let failure = viewModel.joinFailure {
            return (failure.text, true)
        }
        if viewModel.joinRequestPending {
            return (String(localized: "community.join.requested.waiting", defaultValue: "Un administrateur ou un modérateur doit l’accepter.", bundle: .module), false)
        }
        return nil
    }

    // MARK: - Conversations

    @ViewBuilder
    private var conversationsSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            switch conversationsPhase {
            case .loading:
                ProgressView()
                    .tint(MeeshyColors.brandPrimary)
                    .frame(maxWidth: .infinity, minHeight: 120)
                    .accessibilityLabel(String(localized: "community.channels.loading", defaultValue: "Chargement des conversations", bundle: .module))
                    .accessibilityIdentifier("community.channels.loading")
            case .failed:
                EmptyStateView(
                    icon: "exclamationmark.bubble",
                    title: String(localized: "community.channels.failed", defaultValue: "Impossible de charger les conversations", bundle: .module),
                    actionLabel: String(localized: "common.retry", defaultValue: "Réessayer", bundle: .module),
                    onAction: { Task { await viewModel.retryConversations() } }
                )
                .frame(height: 200)
                .accessibilityIdentifier("community.channels.failed")
            case .empty:
                EmptyStateView(
                    icon: "bubble.left.and.bubble.right",
                    title: String(localized: "community.detail.channels.empty.title", defaultValue: "Aucune conversation pour l’instant", bundle: .module),
                    actionLabel: viewModel.isAdmin ? String(localized: "community.detail.channels.empty.action", defaultValue: "Créer une conversation", bundle: .module) : nil,
                    onAction: viewModel.isAdmin ? { showAddChannel = true } : nil
                )
                .frame(height: 200)
            case .listed:
                LazyVStack(spacing: 0) {
                    ForEach(viewModel.conversations, id: \.id) { conversation in
                        Button { onSelectConversation?(conversation) } label: {
                            conversationRow(conversation)
                        }
                        .buttonStyle(MeeshyPointerPlainButtonStyle(shape: .rectangle))
                        .conversationPeekSpeech(conversationId: conversation.id)

                        if conversation.id != viewModel.conversations.last?.id {
                            Divider().padding(.leading, 60)
                        }
                    }
                    if viewModel.hasMoreConversations {
                        nextConversationsFooter
                    }
                }
            }
        }
        .padding(.top, MeeshySpacing.sm)
    }

    private var conversationsPhase: CommunityConversationsPhase {
        CommunityConversationsPhase.of(
            conversationCount: viewModel.conversations.count,
            isLoading: viewModel.isLoading || viewModel.isLoadingConversations,
            firstPageFailed: viewModel.conversationsFirstPageFailed
        )
    }

    /// #23601 — le bout de la liste demande la page suivante ; un échec se dit
    /// par « Réessayer », sans relance automatique.
    @ViewBuilder
    private var nextConversationsFooter: some View {
        if viewModel.conversationsPageFailed {
            Button {
                Task { await viewModel.retryMoreConversations() }
            } label: {
                Text(String(localized: "common.retry", defaultValue: "Réessayer", bundle: .module))
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                    .foregroundStyle(MeeshyColors.brandPrimary)
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(MeeshyPointerPlainButtonStyle(shape: .rectangle))
        } else {
            ProgressView()
                .frame(maxWidth: .infinity, minHeight: 44)
                .task(id: viewModel.conversations.count) {
                    await viewModel.loadMoreConversations()
                }
        }
    }

    private func conversationRow(_ conversation: APIConversation) -> some View {
        HStack(spacing: MeeshySpacing.md) {
            Image(systemName: "number")
                .font(.system(size: MeeshyIconSize.md, weight: .semibold))
                .foregroundStyle(MeeshyColors.brandPrimary)
                .frame(width: MeeshyControlSize.regular, height: MeeshyControlSize.regular)
                .background(MeeshyColors.brandPrimary.opacity(0.1))
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
                .overlay { ConversationPeekOverlay(conversationId: conversation.id, avatarSize: MeeshyControlSize.regular) }

            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(viewModel.conversationTitles[conversation.id] ?? String(localized: "community.detail.channel.fallbackName", defaultValue: "Conversation", bundle: .module))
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
