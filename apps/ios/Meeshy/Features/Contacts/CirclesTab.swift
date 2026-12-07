import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - L'écran « Mes cercles »

/// « Mes cercles » (V3 de la planche `docs/product/vues-complexes-vue-finale.md`), ouvert par le bouton Cercles de
/// l'en-tête de la vue Amis et par `Route.contacts(.circles, circle:)` (#21587, liens profonds et `ProfileDoor`).
struct MyCirclesScreen: View {
    /// Le niveau sur lequel l'écran s'ouvre (#18685).
    var focusedLevel: RelationLevel?

    private var theme: ThemeManager { ThemeManager.shared }
    @Environment(\.routerCommands) private var router
    @State private var scrollRelay = ScrollOffsetRelay()
    @StateObject private var circlesVM = CirclesViewModel()

    var body: some View {
        VStack(spacing: 0) {
            ScrollOffsetReader(relay: scrollRelay) { offset in
                CollapsibleHeader(
                    title: PeopleTab.circles.title,
                    scrollOffset: offset,
                    onBack: { router.pop() },
                    titleColor: theme.textPrimary,
                    backArrowColor: MeeshyColors.indigo500,
                    backgroundColor: theme.backgroundPrimary
                )
            }
            CirclesTab(
                viewModel: circlesVM,
                focusedLevel: focusedLevel,
                onScrollOffsetChange: { scrollRelay.offset = $0 },
                onFindContacts: { router.push(.contacts(.contacts)) }
            )
        }
        .background(theme.backgroundPrimary.ignoresSafeArea())
        .navigationBarHidden(true)
    }
}

// MARK: - La liste « Mes cercles »

/// « Mes cercles » (#13938) : mes liens par niveau, ce qui manque pour monter et mes demandes de montée. Cache
/// d'abord (squelette seulement sur cache vide), états vide / chargement / erreur / hors ligne dessinés.
///
/// Le rail de sections (planche, lois 1 à 15) se pose sous l'en-tête : « Tout », « Demandes de montée », puis un
/// niveau par section non vide. L'introduction et la carte des positions ne paraissent que sous « Tout ».
struct CirclesTab: View {

    /// L'onglet des cercles vide et hors ligne : « Hors ligne » seul s'y lisait comme la PRÉSENCE des personnes
    /// (le même mot nomme l'état d'un contact) ; la ligne dit que c'est le réseau qui manque et ce qui revient
    /// avec lui (règle 7, revue #18088).
    static var offlineEmptyTitle: String {
        String(localized: "circles.offline.empty.title", defaultValue: "Hors ligne : tes cercles reviennent avec le réseau", bundle: .main)
    }
    @ObservedObject var viewModel: CirclesViewModel
    var isActive: Bool = true
    /// Le niveau sur lequel l'onglet s'ouvre (#18685) : sa section se pose en haut dès qu'elle est peinte, une fois.
    var focusedLevel: RelationLevel?
    var onScrollOffsetChange: (CGFloat) -> Void = { _ in }
    var onFindContacts: () -> Void = {}
    private var theme: ThemeManager { ThemeManager.shared }

    @State private var openedRow: CirclesViewModel.Row?
    @State private var hasFocused = false
    /// La puce gardée : « Tout » à chaque ouverture, gardée au retour d'une feuille.
    @State private var railSelection: MeeshySectionRailItem<CirclesSection> = .all
    @StateObject private var sharedLocations = SharedLocationsMapViewModel()

    var body: some View {
        Group {
            if viewModel.showsSkeleton {
                ContactsSkeletonList()
            } else if viewModel.isEmptyState {
                emptyState(
                    icon: "circle.circle.fill",
                    title: String(localized: "circles.empty.title", defaultValue: "Tes cercles se remplissent à mesure que tu échanges", bundle: .main),
                    actionTitle: String(localized: "circles.empty.action", defaultValue: "Trouver des contacts", bundle: .main),
                    action: onFindContacts
                )
            } else if viewModel.visibleLinks.isEmpty, let message = viewModel.errorMessage {
                emptyState(
                    icon: "exclamationmark.triangle",
                    title: message,
                    actionTitle: String(localized: "circles.error.retry", defaultValue: "Réessayer", bundle: .main),
                    action: { Task { await viewModel.load(forceNetwork: true) } }
                )
            } else if viewModel.visibleLinks.isEmpty, viewModel.isOffline {
                emptyState(
                    icon: "wifi.slash",
                    title: Self.offlineEmptyTitle,
                    actionTitle: nil,
                    action: {}
                )
            } else {
                circlesList
            }
        }
        .task(id: isActive) {
            if isActive { await viewModel.load() }
        }
        .task(id: isActive) {
            if isActive { await sharedLocations.appeared() }
        }
        .adaptiveOnChange(of: viewModel.notice) { _, new in
            guard let new else { return }
            FeedbackToastManager.shared.showError(new)
            viewModel.notice = nil
        }
        .sheet(item: $openedRow) { row in
            CircleLinkSheet(viewModel: viewModel, row: row)
        }
        .sheet(item: $viewModel.ritualTarget) { target in
            BloodRitualView(
                target: target,
                onFinished: { Task { await viewModel.ritualFinished() } }
            )
        }
    }

    // MARK: - Liste

    private var circlesList: some View {
        let rail = MeeshySectionRail(filled: viewModel.railSections, requested: railSelection)
        return VStack(spacing: 0) {
            if rail.showsRail {
                ContactsSectionRail(
                    rail: rail,
                    label: String(localized: "circles.rail.label", defaultValue: "Sections de mes cercles", bundle: .main),
                    identifier: "circles.rail",
                    title: { viewModel.railTitle(of: $0) },
                    count: { viewModel.railCount(of: $0) },
                    key: { $0.key },
                    onSelect: { railSelection = $0 }
                )
            }
            ScrollViewReader { proxy in
                circlesScroll(rail)
                    .task(id: viewModel.sections.map(\.level)) { focus(with: proxy) }
            }
        }
        .adaptiveOnChange(of: viewModel.railSections) { _, filled in
            railSelection = MeeshySectionRail<CirclesSection>.kept(requested: railSelection, filled: filled, isSearching: false)
        }
    }

    private func focus(with proxy: ScrollViewProxy) {
        guard !hasFocused, let target = viewModel.focusTarget(for: focusedLevel) else { return }
        hasFocused = true
        proxy.scrollTo(target, anchor: .top)
    }

    /// « Voir le profil », au menu de l'aperçu d'une personne d'un cercle : il faut son pseudo, servi avec le lien.
    private func profileGesture(of row: CirclesViewModel.Row) -> (() -> Void)? {
        guard let username = row.person?.username, !username.isEmpty else { return nil }
        return { router.openProfileSheet(ProfileSheetUser(username: username)) }
    }

    private func circlesScroll(_ rail: MeeshySectionRail<CirclesSection>) -> some View {
        ScrollView(.vertical, showsIndicators: false) {
            ContactsScrollSentinel()
            LazyVStack(alignment: .leading, spacing: 0, pinnedViews: []) {
                banner
                if rail.showsAllOnlyContent {
                    intro
                    SharedLocationsMapSection(viewModel: sharedLocations)
                }
                if rail.shows(.raises) {
                    requestsBlock
                }
                ForEach(viewModel.sections.filter { rail.shows(.level($0.level)) }) { section in
                    sectionHeader(section).id(section.level)
                    ForEach(section.rows) { row in
                        CircleRowView(viewModel: viewModel, row: row, onProfile: profileGesture(of: row)) { openedRow = row }
                    }
                }
            }
            .padding(.top, MeeshySpacing.xs)
        }
        .reportsContactsScroll(active: isActive, onChange: onScrollOffsetChange)
        .refreshable { await viewModel.load(forceNetwork: true) }
    }

    /// Le cache reste affiché ; l'état se dit discrètement au-dessus.
    @ViewBuilder
    private var banner: some View {
        if let message = viewModel.errorMessage {
            HStack(spacing: MeeshySpacing.sm) {
                Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(MeeshyColors.warning)
                Text(message).font(.footnote).foregroundStyle(theme.textSecondary)
                Spacer()
                Button(String(localized: "circles.error.retry", defaultValue: "Réessayer", bundle: .main)) {
                    Task { await viewModel.load(forceNetwork: true) }
                }
                .font(.footnote.weight(.semibold))
            }
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.vertical, MeeshySpacing.sm)
            .accessibilityElement(children: .combine)
        } else if viewModel.isOffline {
            HStack(spacing: MeeshySpacing.sm) {
                Image(systemName: "wifi.slash").foregroundStyle(theme.textMuted)
                Text(String(localized: "circles.offline.banner", defaultValue: "Hors ligne", bundle: .main))
                    .font(.footnote)
                    .foregroundStyle(theme.textSecondary)
                Spacer()
            }
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.vertical, MeeshySpacing.sm)
            .accessibilityElement(children: .combine)
        }
    }

    /// Ce qu'est un cercle, dit au repos sous la barre d'onglets : la phrase est propre à Meeshy, elle n'a pas de (i).
    private var intro: some View {
        Text(String(localized: "circles.intro", defaultValue: "Tes liens, classés par proximité : plus le cercle est proche, plus la personne voit de toi.", bundle: .main))
            .font(.footnote)
            .foregroundStyle(theme.textSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.top, MeeshySpacing.xs)
    }

    private func sectionHeader(_ section: CirclesViewModel.Section) -> some View {
        let title = viewModel.title(of: section.level)
        return HStack(spacing: MeeshySpacing.sm) {
            Text(viewModel.icon(of: section.level)).accessibilityHidden(true)
            Text(title).font(.subheadline.weight(.bold)).foregroundStyle(CircleLevelColor.color(for: section.level))
            Text("\(section.rows.count)").font(.caption.weight(.semibold)).foregroundStyle(theme.textMuted)
            Spacer()
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .padding(.top, MeeshySpacing.lg)
        .padding(.bottom, MeeshySpacing.xs)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .accessibilityLabel("\(title), \(section.rows.count)")
    }

    // MARK: - Demandes de montée

    @ViewBuilder
    private var requestsBlock: some View {
        if !viewModel.incomingRaises.isEmpty || !viewModel.outgoingRaises.isEmpty {
            requestsHeader(count: viewModel.railCount(of: .raises))
            ForEach(viewModel.incomingRaises) { requestRow($0, direction: .received) }
            ForEach(viewModel.outgoingRaises) { requestRow($0, direction: .sent) }
        }
    }

    /// La ligne d'une demande de montée : celle de la vue Amis (#22108), sous le nom que je donne à la personne.
    private func requestRow(_ request: FriendRequest, direction: FriendRequestRowContent.Direction) -> some View {
        let otherId = direction == .received ? request.senderId : request.receiverId
        let other = direction == .received ? request.sender : request.receiver
        let content = FriendRequestRowContent.make(
            request: request,
            direction: direction,
            knownName: viewModel.name(of: otherId, fallback: other?.shownName)
        )
        return LivePresence { FriendRequestRow(
            content: content,
            presence: PresenceManager.shared.knownPresenceState(for: otherId),
            onAction: { act($0, on: request, content: content) }
        )
        .equatable() }
    }

    private func act(_ action: FriendRequestRowContent.Action, on request: FriendRequest, content: FriendRequestRowContent) {
        switch action {
        case .decline: Task { await viewModel.decline(request) }
        case .accept: Task { await viewModel.accept(request) }
        case .cancel: Task { await viewModel.cancel(request) }
        case .ritual: viewModel.openRitual(with: content.personId, fallbackName: content.name)
        }
    }

    /// Le titre des demandes porte leur compte, comme sa puce (loi 6) : le titre de section du kit.
    private func requestsHeader(count: Int) -> some View {
        MeeshySectionHeader(title: CirclesSection.raisesTitle, count: count)
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.top, MeeshySpacing.md)
            .accessibilityIdentifier("circles.section.raises")
    }

    // MARK: - États

    private func emptyState(icon: String, title: String, actionTitle: String?, action: @escaping () -> Void) -> some View {
        VStack(spacing: MeeshySpacing.lg) {
            AdaptiveContentUnavailableView(title, systemImage: icon)
            if let actionTitle {
                Button(actionTitle, action: action)
                    .buttonStyle(.borderedProminent)
                    .tint(MeeshyColors.indigo500)
                    .frame(minHeight: MeeshyControlSize.tapTarget)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// MARK: - Couleur d'un niveau

/// Une couleur par niveau, tirée des jetons `MeeshyColors` (aucune teinte codée en dur).
enum CircleLevelColor {
    static func color(for level: RelationLevel) -> Color {
        switch level {
        case .blood: return MeeshyColors.error
        case .close: return MeeshyColors.warning
        case .friend: return MeeshyColors.success
        case .acquaintance: return MeeshyColors.info
        case .community, .public: return MeeshyColors.neutral500
        }
    }
}
