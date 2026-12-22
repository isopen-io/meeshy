import SwiftUI
import MessageUI
import MeeshySDK
import MeeshyUI

/// Répertoire — le carnet d'adresses synchronisé.
///
/// Chaque ligne porte l'action qui a du sens pour ce contact : « Lui écrire »
/// quand il a un compte Meeshy (le rapprochement s'est fait par numéro, email
/// ou pseudo vCard), « Inviter » sinon.
///
/// Vue Amis v2 (#22468) : « Synchroniser le répertoire » est un bouton de verre
/// de l'en-tête de la feuille (E1), plus une ligne de la liste. Hors recherche,
/// « Sur Meeshy » puis « À inviter » se rangent par lettre, sous un index
/// alphabétique quand la liste est assez longue pour défiler (E2).
struct PhonebookListView: View {
    @ObservedObject var viewModel: PhonebookViewModel
    var isActive: Bool = true
    var onScrollOffsetChange: (CGFloat) -> Void = { _ in }
    /// Appelé juste avant d'ouvrir une conversation : un hôte présenté en feuille s'y referme (#21317).
    var onOpenConversation: () -> Void = {}
    /// L'invitation par e-mail, quand l'hôte l'offre : une entrée en fin de « À inviter » (et dans l'état vide),
    /// qui déplie la carte sous elle. Rare, elle ne tient plus la tête du carnet au repos.
    var emailInvitation: DiscoverViewModel? = nil

    @Environment(\.colorScheme) private var colorScheme
    private var theme: ThemeManager { ThemeManager.shared }
    @Environment(\.routerCommands) private var router

    @State private var invitationTarget: PhonebookInvitation?
    @State private var isOfferingPhone = false
    @State private var showsEmailInvite = false

    var body: some View {
        VStack(spacing: 0) {
            header
            content
        }
        .toolbar {
            ToolbarItem(placement: .primaryAction) { syncButton }
        }
        .task { await viewModel.load() }
        .adaptiveOnChange(of: viewModel.searchQuery) { _, _ in
            Task { await viewModel.searchQueryChanged() }
        }
        .sheet(item: $invitationTarget) { invitation in
            // `SMSComposerView` est le composeur SMS unique de l'app
            // (DiscoverTab.swift) — pas de second composeur à maintenir.
            SMSComposerView(recipients: [invitation.phoneNumber], body: invitation.message)
        }
        .phonePromptBeforeContactSearch(isPresented: $isOfferingPhone, onContinue: synchronize)
    }

    // MARK: - Header (search + filters)

    private var header: some View {
        VStack(spacing: MeeshySpacing.smPlus) {
            ContactsSearchField(
                placeholder: String(localized: "contacts.phonebook.search-placeholder", defaultValue: "Rechercher dans le répertoire", bundle: .main),
                query: $viewModel.searchQuery
            )
            .padding(.horizontal, MeeshySpacing.lg)

            MeeshyChipRow(
                DirectoryFilter.allCases.map { MeeshyChip(id: $0, title: label(for: $0)) },
                selection: [viewModel.activeFilter],
                label: String(localized: "contacts.phonebook.filter.a11y", defaultValue: "Filtrer le répertoire", bundle: .main),
                surface: .theme,
                size: .compact,
                inset: MeeshySpacing.lg,
                onChange: { _, tapped in viewModel.setFilter(tapped) }
            )
        }
        .padding(.vertical, MeeshySpacing.sm)
    }

    /// Synchronisation explicite : relit le carnet de l'appareil et le renvoie. Un bouton de verre de 40 de l'en-tête
    /// de la feuille (E1), comme ses voisins de la vue Amis ; sa cible tactile déborde le disque.
    private var syncButton: some View {
        MeeshyGlassButton(
            label: String(localized: "contacts.phonebook.sync-a11y", defaultValue: "Synchroniser le répertoire", bundle: .main),
            value: viewModel.lastSync?.sentence,
            size: .s40,
            tone: .theme,
            glyphTint: viewModel.lastSync == nil ? MeeshyColors.indigo500 : MeeshyColors.success,
            action: { offerPhoneThenSearch() }
        ) {
            if viewModel.isSyncing {
                ProgressView().progressViewStyle(.circular)
            } else if viewModel.lastSync != nil {
                MeeshyGlassButtonSymbol("checkmark")
            } else {
                MeeshyGlassButtonSymbol("arrow.triangle.2.circlepath")
            }
        }
        .meeshyMotion(.morph, value: viewModel.lastSync)
        .disabled(viewModel.isSyncing)
        .accessibilityIdentifier("contacts.phonebook.sync")
        .task(id: viewModel.lastSync) {
            guard viewModel.lastSync != nil, await cancellableSleep(for: .seconds(3)) else { return }
            viewModel.acknowledgeSync()
        }
    }

    private func label(for filter: DirectoryFilter) -> String {
        switch filter {
        case .all:
            return String(localized: "contacts.phonebook.filter.all", defaultValue: "Tous", bundle: .main)
        case .meeshy:
            let count = viewModel.meeshyCount
            let base = String(localized: "contacts.phonebook.filter.meeshy", defaultValue: "Sur Meeshy", bundle: .main)
            return count > 0 ? "\(base) (\(count))" : base
        case .invitable:
            return String(localized: "contacts.phonebook.filter.invitable", defaultValue: "À inviter", bundle: .main)
        }
    }

    // MARK: - Content

    @ViewBuilder
    private var content: some View {
        if viewModel.loadState == .loading && viewModel.isEmpty {
            ContactsSkeletonList()
        } else if viewModel.visibleContacts.isEmpty && !viewModel.showsPlatformResults {
            VStack(spacing: 0) {
                emptyState
                emailInviteEntry
            }
        } else {
            list(letters: viewModel.letters)
        }
    }

    /// La liste : hors recherche, rangée par lettre (E2), avec l'index à droite quand elle est assez longue pour
    /// défiler ; pendant une recherche, les réponses dans l'ordre servi, puis le relais de la plateforme.
    private func list(letters: PhonebookLetters?) -> some View {
        let indexed = letters.map { AlphabetIndex.showsRail(entries: $0.count, isSearching: viewModel.isSearching) } ?? false
        return ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: false) {
                ContactsScrollSentinel()
                LazyVStack(spacing: 0) {
                    if let letters {
                        letterSection(letters.onMeeshy, title: letters.hasBoth ? sectionTitle(onMeeshy: true) : nil,
                                      scope: PhonebookLetters.onMeeshyScope)
                        letterSection(letters.toInvite, title: letters.hasBoth ? sectionTitle(onMeeshy: false) : nil,
                                      scope: PhonebookLetters.toInviteScope)
                        emailInviteEntry
                    } else {
                        ForEach(viewModel.visibleContacts) { contact in
                            row(contact)
                        }
                    }

                    if viewModel.showsPlatformResults {
                        platformSection
                    }
                }
                .padding(.top, MeeshySpacing.xs)
                .padding(.trailing, indexed ? AlphabetIndexRail.listInset : 0)
            }
            .reportsContactsScroll(active: isActive, onChange: onScrollOffsetChange)
            .refreshable { await viewModel.load(forceNetwork: true) }
            .overlay(alignment: .trailing) {
                if indexed, let letters {
                    AlphabetIndexRail(filled: letters.filled, identifier: "contacts.phonebook.index") { letter in
                        guard let anchor = letters.anchor(for: letter) else { return }
                        proxy.scrollTo(anchor, anchor: .top)
                    }
                }
            }
        }
    }

    /// Un groupe du carnet sous ses en-têtes de lettre ; son titre de section quand les deux groupes sont là. Chaque
    /// lettre porte l'ancre où l'index mène.
    @ViewBuilder
    private func letterSection(_ groups: [AlphabetGroup<DirectoryContact>], title: String?, scope: String) -> some View {
        if !groups.isEmpty {
            if let title {
                // « Sur Meeshy » se compte déjà sur sa puce de filtre ; « À inviter » ne se compte qu'ici.
                MeeshySectionHeader(title: title,
                                    count: scope == PhonebookLetters.toInviteScope ? groups.reduce(0) { $0 + $1.items.count } : nil)
                    .padding(.horizontal, MeeshySpacing.xl)
                    .padding(.top, MeeshySpacing.md)
            }
            ForEach(AlphabetIndex.anchored(groups, in: scope)) { anchored in
                VStack(alignment: .leading, spacing: 0) {
                    AlphabetLetterHeader(letter: anchored.group.letter).equatable()
                    ForEach(anchored.group.items) { contact in
                        row(contact)
                    }
                }
                .id(anchored.id)
            }
        }
    }

    private func sectionTitle(onMeeshy: Bool) -> String {
        onMeeshy
            ? String(localized: "contacts.phonebook.filter.meeshy", defaultValue: "Sur Meeshy", bundle: .main)
            : String(localized: "contacts.phonebook.filter.invitable", defaultValue: "À inviter", bundle: .main)
    }

    /// La ligne d'un contact : « Lui écrire » pour un compte Meeshy, « Inviter » par SMS sinon.
    private func row(_ contact: DirectoryContact) -> some View {
        LivePresence { DirectoryPersonRow(
            name: contact.resolvedName,
            subtitle: contact.subtitle,
            avatarURL: contact.matchedUser?.avatar,
            presence: contact.matchedUser.map { PresenceManager.shared.resolvedState(userId: $0.id, isOnline: $0.isOnline, lastActiveAt: $0.lastActiveAt) },
            ring: contact.matchedUser?.avatarRing,
            action: contact.isOnMeeshy ? .write : .invite,
            accessibilityDetail: contact.isOnMeeshy
                ? String(localized: "contacts.phonebook.on-meeshy", defaultValue: "sur Meeshy", bundle: .main)
                : String(localized: "contacts.phonebook.not-on-meeshy", defaultValue: "pas encore sur Meeshy", bundle: .main),
            isDark: colorScheme == .dark,
            onAction: { contact.isOnMeeshy ? open(contact) : invite(contact) }
        )
        .equatable() }
    }

    /// Relais de recherche : le répertoire n'a rien, on montre ce que la
    /// plateforme sait — sous un en-tête qui dit d'où viennent ces gens, pour
    /// qu'aucune ligne ne se fasse passer pour un contact du carnet.
    @ViewBuilder
    private var platformSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            HStack(spacing: MeeshySpacing.xsPlus) {
                Text(String(localized: "contacts.phonebook.platform-results", defaultValue: "Sur Meeshy, hors de ton répertoire", bundle: .main))
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(theme.textMuted)

                if viewModel.isSearchingPlatform {
                    ProgressView().progressViewStyle(.circular).scaleEffect(0.6)
                }
            }
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.top, MeeshySpacing.lg)

            if viewModel.platformResults.isEmpty && !viewModel.isSearchingPlatform {
                Text(String(localized: "contacts.phonebook.platform-none", defaultValue: "Aucun utilisateur ne correspond", bundle: .main))
                    .font(.subheadline)
                    .foregroundStyle(theme.textMuted)
                    .padding(.horizontal, MeeshySpacing.xl)
                    .padding(.vertical, MeeshySpacing.sm)
            } else {
                ForEach(viewModel.platformResults) { user in
                    LivePresence { DirectoryPersonRow(
                        name: user.displayName.flatMap { $0.isEmpty ? nil : $0 } ?? user.username,
                        subtitle: "@\(user.username)",
                        avatarURL: user.avatar,
                        presence: PresenceManager.shared.resolvedState(userId: user.id, isOnline: user.isOnline),
                        ring: user.avatarRing,
                        action: .write,
                        isDark: colorScheme == .dark,
                        onAction: { openPlatformUser(user) }
                    )
                    .equatable() }
                }
            }
        }
    }

    /// « Inviter par e-mail » : la carte paraît sous l'entrée qui l'ouvre, ancrée à elle.
    @ViewBuilder
    private var emailInviteEntry: some View {
        if let emailInvitation {
            VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
                Button {
                    showsEmailInvite.toggle()
                } label: {
                    HStack(spacing: MeeshySpacing.md) {
                        Image(systemName: "envelope.fill")
                            .foregroundStyle(MeeshyColors.indigo500)
                            .accessibilityHidden(true)
                        Text(String(localized: "contacts.discover.email.title", defaultValue: "Inviter par email", bundle: .main))
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(theme.textPrimary)
                        Spacer()
                        Image(systemName: "chevron.down")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(theme.textMuted)
                            .rotationEffect(.degrees(showsEmailInvite ? 180 : 0))
                            .accessibilityHidden(true)
                    }
                    .frame(minHeight: MeeshyControlSize.tapTarget)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(showsEmailInvite ? [.isSelected] : [])
                .accessibilityIdentifier("contacts.phonebook.email-invite")
                if showsEmailInvite {
                    InviteByEmailCard(viewModel: emailInvitation)
                        .meeshyTransition(.opacity.combined(with: .move(edge: .top)))
                }
            }
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.vertical, MeeshySpacing.sm)
            .meeshyMotion(.rise, value: showsEmailInvite)
        }
    }

    private var emptyState: some View {
        EmptyStateView(
            icon: "person.crop.circle.badge.questionmark",
            title: viewModel.isEmpty
                ? String(localized: "contacts.phonebook.empty", defaultValue: "Répertoire vide", bundle: .main)
                : String(localized: "contacts.phonebook.no-results", defaultValue: "Aucun résultat", bundle: .main),
            actionLabel: viewModel.isEmpty
                ? String(localized: "contacts.phonebook.empty.action", defaultValue: "Synchroniser", bundle: .main)
                : nil,
            onAction: viewModel.isEmpty ? { offerPhoneThenSearch() } : nil
        )
    }

    // MARK: - Actions

    /// Synchroniser, c'est chercher ses contacts : un compte sans numéro se voit
    /// d'abord proposer d'en ajouter un (#8843), puis la synchronisation part.
    private func offerPhoneThenSearch() {
        guard PhonePromptPolicy.shouldOffer(user: AuthManager.shared.currentUser) else {
            synchronize()
            return
        }
        isOfferingPhone = true
    }

    private func synchronize() {
        Task { await viewModel.synchronize() }
    }

    private func open(_ contact: DirectoryContact) {
        Task {
            guard let conversation = await viewModel.startConversation(with: contact) else { return }
            HapticFeedback.success()
            onOpenConversation()
            router.navigateToConversation(conversation)
        }
    }

    private func openPlatformUser(_ user: UserSearchResult) {
        Task {
            guard let conversation = await viewModel.startConversation(withUserId: user.id) else { return }
            HapticFeedback.success()
            onOpenConversation()
            router.navigateToConversation(conversation)
        }
    }

    private func invite(_ contact: DirectoryContact) {
        // Les gardes (SMS, numéro) sont celles de « Mes amis » ; le texte porte le lien de parrainage.
        guard let draft = PhonebookInvitation.prepare(for: contact) else { return }
        Task {
            let message = await viewModel.invitationMessage(for: contact)
            invitationTarget = PhonebookInvitation(phoneNumber: draft.phoneNumber, message: message)
        }
    }
}

// MARK: - Invitation

struct PhonebookInvitation: Identifiable {
    let phoneNumber: String
    let message: String
    var id: String { phoneNumber }

    /// L'invitation par SMS d'un contact hors Meeshy. `nil`, et un message le dit, quand l'appareil
    /// n'envoie pas de SMS ou que le contact n'a pas de numéro. Partagée par le carnet et « Mes amis ».
    static func prepare(for contact: DirectoryContact) -> PhonebookInvitation? {
        guard MFMessageComposeViewController.canSendText() else {
            FeedbackToastManager.shared.showError(
                String(localized: "contacts.phonebook.sms-unavailable", defaultValue: "Cet appareil ne peut pas envoyer de SMS", bundle: .main)
            )
            return nil
        }
        guard let phoneNumber = contact.invitablePhoneNumber else {
            FeedbackToastManager.shared.showError(
                String(localized: "contacts.phonebook.invite-no-number", defaultValue: "Ce contact n'a pas de numéro", bundle: .main)
            )
            return nil
        }
        return PhonebookInvitation(
            phoneNumber: phoneNumber,
            message: PhonebookViewModel.invitationMessage(name: contact.resolvedName)
        )
    }
}
