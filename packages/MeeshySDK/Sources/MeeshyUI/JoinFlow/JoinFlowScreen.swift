import SwiftUI
import Combine
import MeeshySDK

public struct JoinFlowScreen<ViewModel: JoinFlowModeling>: View {
    @ObservedObject private var viewModel: ViewModel
    @Environment(\.colorScheme) private var colorScheme
    private var theme: ThemePalette { ThemePalette(colorScheme: colorScheme) }
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    /// La médaille de réussite a rebondi : la célébration se joue une fois, à l'arrivée.
    @State private var celebrated = false

    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    let isSignedIn: Bool
    let onAccountRequest: ((InviteLandingChoice) -> Void)?
    let onJoinSuccess: (AnonymousJoinResponse) -> Void

    /// - Parameters:
    ///   - isSignedIn: un compte est présent (entrée anonyme DÉLIBÉRÉE) — la
    ///     page d'invitation propose alors le compte d'abord.
    ///   - onAccountRequest: « Se connecter » / « Créer un compte » (ou
    ///     « Rejoindre avec mon compte ») — la feuille se ferme et l'hôte
    ///     conduit la personne vers son compte.
    public init(
        viewModel: ViewModel,
        isSignedIn: Bool = false,
        onAccountRequest: ((InviteLandingChoice) -> Void)? = nil,
        onJoinSuccess: @escaping (AnonymousJoinResponse) -> Void
    ) {
        self.viewModel = viewModel
        self.isSignedIn = isSignedIn
        self.onAccountRequest = onAccountRequest
        self.onJoinSuccess = onJoinSuccess
    }

    private var isDark: Bool { theme.mode.isDark }

    public var body: some View {
        ZStack {
            background

            VStack(spacing: 0) {
                // L'accueil et le formulaire portent leur propre rangée d'en-tête, ✕ à la même place.
                if viewModel.phase != .preview && viewModel.phase != .form {
                    headerBar
                }

                switch viewModel.phase {
                case .loading:
                    loadingState
                case .preview:
                    if let info = viewModel.linkInfo {
                        InviteLandingView(
                            info: info,
                            isSignedIn: isSignedIn,
                            onChoice: { handleLandingChoice($0) },
                            onClose: { dismiss() }
                        )
                        .meeshyTransition(.move(edge: .trailing).combined(with: .opacity))
                    }
                case .form:
                    AnonymousJoinFormView(viewModel: viewModel) {
                        guard viewModel.entry == .landing else { return dismiss() }
                        meeshyWithMotion(.travel, reduceMotion: reduceMotion) {
                            viewModel.phase = .preview
                        }
                    }
                    .meeshyTransition(.move(edge: .trailing).combined(with: .opacity))
                case .success:
                    successState
                        .meeshyPopTransition()
                case .gone:
                    goneState
                        .meeshyTransition(.opacity)
                case .error(let message):
                    errorState(message)
                        .meeshyTransition(.opacity)
                }
            }
        }
        .presentationDragIndicator(.visible)
        .task {
            await viewModel.loadLinkInfo()
        }
        .meeshyMotion(.rise, value: viewModel.phase == .loading)
    }

    private func handleLandingChoice(_ choice: InviteLandingChoice) {
        guard choice == .joinAnonymously else {
            dismiss()
            onAccountRequest?(choice)
            return
        }
        meeshyWithMotion(.travel, reduceMotion: reduceMotion) {
            viewModel.proceedToForm()
        }
    }

    // MARK: - Background

    private var background: some View {
        ZStack {
            theme.backgroundPrimary
                .ignoresSafeArea()

            Circle()
                .fill(MeeshyColors.indigo500.opacity(isDark ? 0.06 : 0.04))
                .frame(width: 300, height: 300)
                .blur(radius: 80)
                .offset(x: -60, y: -120)
                .ignoresSafeArea()

            Circle()
                .fill(MeeshyColors.indigo400.opacity(isDark ? 0.04 : 0.02))
                .frame(width: 200, height: 200)
                .blur(radius: 60)
                .offset(x: 100, y: 80)
                .ignoresSafeArea()
        }
    }

    // MARK: - Header

    /// ✕ en tête à GAUCHE sur toutes les phases du flux (même place que l'accueil et le formulaire), puis le titre.
    private var headerBar: some View {
        HStack(spacing: MeeshySpacing.md) {
            MeeshyGlassButton(systemImage: "xmark",
                              label: String(localized: "joinFlow.close.accessibilityLabel", defaultValue: "Fermer", bundle: .module),
                              size: .s36, tone: .theme, action: { dismiss() })

            Text(String(localized: "joinFlow.header.title", defaultValue: "Rejoindre", bundle: .module))
                .font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .semibold, design: .rounded))
                .foregroundStyle(theme.textPrimary)
                .accessibilityAddTraits(.isHeader)

            Spacer()
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .padding(.top, MeeshySpacing.lg)
        .padding(.bottom, MeeshySpacing.sm)
    }

    // MARK: - Loading

    private var loadingState: some View {
        VStack(spacing: MeeshySpacing.xl) {
            Spacer()

            ProgressView()
                .scaleEffect(1.2)
                .tint(MeeshyColors.indigo400)

            Text(String(localized: "joinFlow.loading.message", defaultValue: "Chargement du lien...", bundle: .module))
                .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .medium))
                .foregroundStyle(theme.textMuted)

            Spacer()
        }
        .frame(maxWidth: .infinity)
    }

    // MARK: - Success

    private var successState: some View {
        VStack(spacing: MeeshySpacing.xl) {
            Spacer()

            ZStack {
                Circle()
                    .fill(MeeshyColors.success.opacity(0.15))
                    .frame(width: 100, height: 100)

                Image(systemName: "checkmark.circle.fill")
                    .font(MeeshyFont.relative(56))
                    .foregroundStyle(MeeshyColors.success)
            }
            // Rebond franc à l'arrivée (K26 `celebrate`) ; sous mouvement réduit, la médaille paraît, sans rebond.
            .scaleEffect(celebrated || reduceMotion ? 1 : 0.6)
            .animation(MeeshyMotion.animation(named: .celebrate, reduce: reduceMotion), value: celebrated)
            .onAppear { celebrated = true }

            Text(String(localized: "joinFlow.success.title", defaultValue: "Bienvenue !", bundle: .module))
                .font(MeeshyFont.relative(MeeshyFont.titleSize, weight: .bold, design: .rounded))
                .foregroundStyle(theme.textPrimary)

            if let result = viewModel.joinResult {
                Text(JoinFlowCopy.joinedSentence(conversationTitle: result.conversation.title, username: result.participant.username))
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .medium))
                    .foregroundStyle(theme.textSecondary)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, MeeshySpacing.xxxl + MeeshySpacing.sm)
            }

            Button {
                if let result = viewModel.joinResult {
                    onJoinSuccess(result)
                }
                dismiss()
            } label: {
                HStack(spacing: MeeshySpacing.sm) {
                    Image(systemName: "bubble.left.and.bubble.right.fill")
                        .font(MeeshyFont.relative(MeeshyIconSize.md))
                    Text(String(localized: "joinFlow.success.openConversation", defaultValue: "Ouvrir la conversation", bundle: .module))
                        .font(MeeshyFont.relative(MeeshyFont.calloutSize, weight: .bold))
                }
                .foregroundStyle(.white)
                .frame(maxWidth: .infinity)
                .padding(.vertical, MeeshySpacing.lg)
                .background(MeeshyColors.brandGradient)
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.lg))
            }
            .padding(.horizontal, MeeshySpacing.xxxl + MeeshySpacing.sm)
            .padding(.top, MeeshySpacing.md)

            Spacer()
        }
    }

    // MARK: - Error

    /// Le lien n'est plus valable (planche `Etat-Erreur` vue 3) : le billet barré du lien (K30), le bloc d'état (K38)
    /// sans « Réessayer » — le lien ne reviendra pas —, la carte de son créateur (K39), puis « Fermer ». Billet et carte
    /// ne viennent que de l'aperçu déjà servi : un lien mort dès l'ouverture garde le seul bloc d'état.
    private var goneState: some View {
        let gone = JoinFlowGoneLink(info: viewModel.linkInfo)
        return ScrollView(showsIndicators: false) {
            VStack(spacing: MeeshySpacing.xl) {
                Spacer(minLength: MeeshySpacing.xxl)
                if let gone { goneTicket(gone) }
                MeeshyStateBlock(
                    kind: .denied,
                    title: JoinFlowCopy.goneTitle(in: .module),
                    message: JoinFlowCopy.goneMessage(creatorFirstName: gone?.creator?.firstName, in: .module),
                    primary: nil,
                    art: gone == nil ? .glyph : .none,
                    systemImage: "link"
                )
                if let creator = gone?.creator { goneCreator(creator) }
                MeeshyButton(String(localized: "joinFlow.error.close", defaultValue: "Fermer", bundle: .module),
                             systemImage: "xmark", width: .fill, action: { dismiss() })
            }
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.bottom, MeeshySpacing.xxl)
        }
        .accessibilityIdentifier("joinFlow.gone")
    }

    private func goneTicket(_ gone: JoinFlowGoneLink) -> some View {
        let title = gone.title ?? JoinFlowCopy.goneInvitation(in: .module)
        let address = ShareLinkAddress(linkId: gone.linkId).displayString
        return MeeshyTicket(title: title, code: address, tint: theme.textMuted, systemImage: "bubble.left.and.bubble.right",
                            size: .row, kind: .struck,
                            label: JoinFlowCopy.goneTicketLabel(title: title, address: address, in: .module))
            .rotationEffect(.degrees(-2.5))
            .padding(.horizontal, MeeshySpacing.md)
            .accessibilityIdentifier("joinFlow.gone.ticket")
    }

    private func goneCreator(_ creator: JoinFlowGoneLink.Creator) -> some View {
        MeeshyPersonRow(title: creator.name, subtitle: "@\(creator.username)",
                        meta: JoinFlowCopy.goneCreatorCaption(in: .module), showsDivider: false,
                        avatar: {
                            MeeshyAvatar(name: creator.name, context: .userListItem,
                                         accentColor: DynamicColorGenerator.colorForName(creator.username),
                                         avatarURL: creator.avatar, isDark: isDark)
                        })
            .accessibilityIdentifier("joinFlow.gone.creator")
    }

    private func errorState(_ message: String) -> some View {
        VStack(spacing: MeeshySpacing.xl) {
            Spacer()

            ZStack {
                Circle()
                    .fill(MeeshyColors.error.opacity(0.15))
                    .frame(width: 100, height: 100)

                Image(systemName: "exclamationmark.triangle.fill")
                    .font(MeeshyFont.relative(MeeshyIconSize.hero))
                    .foregroundStyle(MeeshyColors.error)
            }

            Text(String(localized: "joinFlow.error.title", defaultValue: "Lien indisponible", bundle: .module))
                .font(MeeshyFont.relative(MeeshyFont.titleSize, weight: .bold, design: .rounded))
                .foregroundStyle(theme.textPrimary)

            Text(message)
                .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .medium))
                .foregroundStyle(theme.textSecondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, MeeshySpacing.xxxl + MeeshySpacing.sm)

            Button {
                Task { await viewModel.loadLinkInfo() }
            } label: {
                HStack(spacing: MeeshySpacing.sm) {
                    Image(systemName: "arrow.clockwise")
                    Text(String(localized: "joinFlow.error.retry", defaultValue: "Réessayer", bundle: .module))
                        .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                }
                .foregroundStyle(MeeshyColors.indigo400)
                .padding(.horizontal, MeeshySpacing.xxl)
                .padding(.vertical, MeeshySpacing.md)
                .background(
                    Capsule()
                        .strokeBorder(MeeshyColors.indigo400.opacity(0.4), lineWidth: MeeshyBorder.emphasis)
                )
            }
            .padding(.top, MeeshySpacing.sm)

            Button(String(localized: "joinFlow.error.close", defaultValue: "Fermer", bundle: .module)) {
                dismiss()
            }
            .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .medium))
            .foregroundStyle(theme.textMuted)
            .padding(.top, MeeshySpacing.xs)

            Spacer()
        }
    }
}
