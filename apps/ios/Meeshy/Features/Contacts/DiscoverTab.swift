import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI
import MessageUI

/// Les résultats de la recherche de personnes de la vue Amis (#21317) : une ligne par compte, avec
/// « Ajouter » (qui devient « En attente », `ConnectionActionView`). La saisie vit dans l'en-tête de
/// la vue Amis ; cette section ne monte ni champ ni défilement.
struct DiscoverTab: View {
    @ObservedObject var viewModel: DiscoverViewModel
    /// Les personnes que la vue Amis montre déjà au-dessus, dans ses sections (vue Amis v3, M2) : la recherche de
    /// comptes ne les redit pas, et se pose alors sous son titre.
    var excluding: Set<String> = []
    private var theme: ThemeManager { ThemeManager.shared }
    @EnvironmentObject private var statusViewModel: StatusViewModel
    @Environment(\.routerCommands) private var router

    var body: some View {
        let found = viewModel.searchResults.filter { !excluding.contains($0.id) }
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            if viewModel.isSearching && found.isEmpty {
                searching
            } else if !found.isEmpty {
                if !excluding.isEmpty {
                    MeeshySectionHeader(
                        title: String(localized: "contacts.phonebook.filter.meeshy", defaultValue: "Sur Meeshy", bundle: .main),
                        count: nil
                    )
                    .padding(.horizontal, MeeshySpacing.xs)
                    .accessibilityIdentifier("friends.search.accounts")
                }
                searchResults(found)
            } else if excluding.isEmpty {
                noResults
            }
        }
        .padding(.horizontal, MeeshySpacing.lg)
    }

    private var searching: some View {
        HStack {
            Spacer()
            ProgressView().tint(MeeshyColors.indigo500)
            Spacer()
        }
        .padding(.top, MeeshySpacing.xl)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(String(localized: "accessibility.searching", defaultValue: "Recherche en cours", bundle: .main))
    }

    private var noResults: some View {
        VStack(spacing: MeeshySpacing.md) {
            Image(systemName: "magnifyingglass")
                .font(.system(.title).weight(.light))
                .foregroundStyle(theme.textMuted.opacity(0.4))
                .accessibilityHidden(true)
            Text(String(localized: "contacts.discover.no-results", defaultValue: "Aucun utilisateur trouvé", bundle: .main))
                .font(.subheadline.weight(.medium))
                .foregroundStyle(theme.textMuted)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, MeeshySpacing.xxxl)
        .accessibilityElement(children: .combine)
    }

    private func searchResults(_ found: [UserSearchResult]) -> some View {
        LazyVStack(spacing: 0) {
            ForEach(Array(found.enumerated()), id: \.element.id) { index, user in
                searchResultRow(user, index: index)
            }
        }
    }

    private func searchResultRow(_ user: UserSearchResult, index: Int) -> some View {
        let name = user.displayName ?? user.username
        let color = DynamicColorGenerator.colorForName(name)
        let profileUser = ProfileSheetUser(userId: user.id, username: user.username, displayName: user.displayName, avatarURL: user.avatar)

        return HStack(spacing: MeeshySpacing.mdPlus) {
            MeeshyAvatar(
                name: name,
                context: .userListItem,
                accentColor: color,
                avatarURL: user.avatar,
                moodEmoji: statusViewModel.statusForUser(userId: user.id)?.moodEmoji,
                presenceState: PresenceManager.shared.resolvedState(userId: user.id, isOnline: user.isOnline),
                ring: user.avatarRing,
                onMoodTap: statusViewModel.moodTapHandler(for: user.id)
            )
            .onTapGesture { router.openProfileSheet(profileUser) }
            .accessibilityAction(named: Text(String(localized: "bubble.avatar.viewProfile", defaultValue: "Voir le profil", bundle: .main))) { router.openProfileSheet(profileUser) }
            .countsImpression(of: statusViewModel.statusForUser(userId: user.id)?.id) {
                statusViewModel.trackImpression($0)
            }

            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(name)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(theme.textPrimary)
                    .lineLimit(1)
                Text("@\(user.username)")
                    .font(.caption.weight(.medium))
                    .foregroundStyle(theme.textMuted)
            }
            .contentShape(Rectangle())
            .onTapGesture { router.openProfileSheet(profileUser) }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isButton)
            .accessibilityHint(String(localized: "bubble.avatar.viewProfile", defaultValue: "Voir le profil", bundle: .main))
            .accessibilityAction { router.openProfileSheet(profileUser) }

            Spacer()

            ConnectionActionView(
                userId: user.id,
                userName: name,
                accentColor: MeeshyColors.indigo500,
                onError: { FeedbackToastManager.shared.showError($0) },
                onSuccess: { FeedbackToastManager.shared.showSuccess($0) }
            )
        }
        .padding(.horizontal, MeeshySpacing.xs)
        .padding(.vertical, MeeshySpacing.smPlus)
        // K1 : un appui long, où que le doigt se pose, ouvre l'aperçu de la personne trouvée et son menu.
        .modifier(PersonPreview(PersonPreviewMenu(
            person: FriendRequestUser(previewing: user), relation: .stranger,
            moodEmoji: statusViewModel.statusForUser(userId: user.id)?.moodEmoji,
            presence: PresenceManager.shared.resolvedState(userId: user.id, isOnline: user.isOnline),
            onOpen: { router.openProfileSheet(profileUser) }
        )))
        .animation(.spring(response: 0.4, dampingFraction: 0.8).delay(Double(index) * 0.04), value: viewModel.searchResults.count)
    }
}

// MARK: - Invitation par e-mail

/// Inviter quelqu'un par son adresse e-mail — la carte de l'écran des contacts de la vue Amis.
///
/// « Envoyer » reste grisé tant que l'adresse ne peut pas en être une, ou que c'est la sienne.
/// La ligne d'aide n'apparaît qu'après un @ ou en quittant le champ, et VoiceOver la lit.
struct InviteByEmailCard: View {
    @ObservedObject var viewModel: DiscoverViewModel
    private var theme: ThemeManager { ThemeManager.shared }
    @FocusState private var isEmailFocused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.smPlus) {
            Label(String(localized: "contacts.discover.email.title", defaultValue: "Inviter par email", bundle: .main), systemImage: "envelope.fill")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(theme.textPrimary)

            HStack(spacing: MeeshySpacing.smPlus) {
                emailField
                sendButton
            }

            if let hint = viewModel.emailHint {
                Text(hint)
                    .font(.caption)
                    .foregroundStyle(theme.textMuted)
            }
        }
        .padding(MeeshySpacing.mdPlus)
        .glassCard()
        .onAppear { viewModel.accountEmail = AuthManager.shared.currentUser?.email }
        .adaptiveOnChange(of: isEmailFocused) { wasFocused, isFocused in
            guard wasFocused, !isFocused, !viewModel.emailText.isEmpty else { return }
            viewModel.hasLeftEmailField = true
        }
        .adaptiveOnChange(of: viewModel.emailHint) { _, hint in
            guard let hint else { return }
            UIAccessibility.post(notification: .announcement, argument: hint)
        }
    }

    private var emailField: some View {
        TextField(String(localized: "contacts.discover.email.placeholder", defaultValue: "Adresse email", bundle: .main), text: $viewModel.emailText)
            .font(.subheadline)
            .foregroundStyle(theme.textPrimary)
            .keyboardType(.emailAddress)
            .textContentType(.emailAddress)
            .autocorrectionDisabled()
            .textInputAutocapitalization(.never)
            .submitLabel(.send)
            .focused($isEmailFocused)
            .onSubmit {
                viewModel.hasLeftEmailField = true
                send()
            }
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.vertical, MeeshySpacing.smPlus)
            .background(theme.inputBackground)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
            .accessibilityHint(viewModel.emailHint ?? "")
    }

    private var sendButton: some View {
        Button(action: send) {
            Text(String(localized: "common.send", defaultValue: "Envoyer", bundle: .main))
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Color.white)
                .padding(.horizontal, MeeshySpacing.mdPlus)
                .padding(.vertical, MeeshySpacing.smPlus)
                .background(
                    Capsule().fill(
                        viewModel.canSendInvitation
                        ? MeeshyColors.indigo500
                        : MeeshyColors.indigo500.opacity(0.4)
                    )
                )
        }
        .disabled(!viewModel.canSendInvitation)
        .accessibilityLabel(String(localized: "contacts.discover.email.send-a11y", defaultValue: "Envoyer l'invitation par email", bundle: .main))
        .accessibilityHint(viewModel.sendUnavailableReason ?? "")
    }

    private func send() {
        guard viewModel.canSendInvitation else { return }
        Task { await viewModel.sendEmailInvitation() }
    }
}

// MARK: - SMS Composer

struct SMSComposerView: UIViewControllerRepresentable {
    let recipients: [String]
    let body: String

    func makeUIViewController(context: Context) -> MFMessageComposeViewController {
        let controller = MFMessageComposeViewController()
        controller.recipients = recipients
        controller.body = body
        controller.messageComposeDelegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ uiViewController: MFMessageComposeViewController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator() }

    @MainActor
    class Coordinator: NSObject, MFMessageComposeViewControllerDelegate {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
        nonisolated func messageComposeViewController(_ controller: MFMessageComposeViewController, didFinishWith result: MessageComposeResult) {
            Task { @MainActor in
                controller.dismiss(animated: true)
            }
        }
    }
}
