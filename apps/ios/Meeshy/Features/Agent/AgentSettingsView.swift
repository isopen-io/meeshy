import SwiftUI
import MeeshySDK
import MeeshyUI

/// « Agent Meeshy » dans les Réglages (#24284) : ce qu'est l'agent, l'interrupteur, sa façon de répondre, ce qui part et
/// vers qui, et « Oublier notre échange ». Un réglage n'apparaît que lorsqu'il a un effet : agent activé.
struct AgentSettingsView: View {
    @Environment(\.dismiss) private var dismiss
    private var theme: ThemeManager { ThemeManager.shared }
    @StateObject private var viewModel: AgentSettingsViewModel
    @State private var isForgetConfirmationPresented = false

    init() {
        // L'écran compose ses dépendances : le modèle ne lit aucun singleton.
        _viewModel = StateObject(wrappedValue: AgentSettingsViewModel(
            service: AgentAssistantService.shared,
            networkMonitor: NetworkMonitor.shared,
            cache: AgentAssistantCache(accountId: AuthManager.shared.currentUser?.id),
            openConversation: { DeepLinkRouter.shared.pendingDeepLink = .conversation(id: $0) },
            tell: { notice in
                switch notice {
                case .success(let text): FeedbackToastManager.shared.showSuccess(text)
                case .failure(let text): FeedbackToastManager.shared.showError(text)
                }
            }
        ))
    }

    var body: some View {
        ZStack {
            theme.backgroundGradient.ignoresSafeArea()
            CollapsibleHeaderPage(
                title: AgentWording.title,
                onBack: { dismiss() },
                titleColor: theme.textPrimary,
                backArrowColor: MeeshyColors.brandPrimary,
                backgroundColor: theme.backgroundPrimary,
                content: { content }
            )
        }
        .task { await viewModel.load() }
        .sheet(isPresented: $viewModel.isConsentPresented) {
            AgentConsentSheet(
                provider: viewModel.state?.provider,
                accept: { Task { await viewModel.acceptConsent() } },
                cancel: { viewModel.isConsentPresented = false }
            )
        }
        .alert(AgentWording.forgetTitle, isPresented: $isForgetConfirmationPresented) {
            Button(AgentWording.forgetConfirm, role: .destructive) { Task { await viewModel.forgetExchange() } }
            Button(AgentWording.forgetCancel, role: .cancel) {}
        } message: {
            Text(AgentWording.forgetMessage)
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xl) {
            SettingsSentence(text: AgentWording.intro)
            if let state = viewModel.state {
                switchSection(state)
                if state.granted { AgentStyleSection(settings: state.settings, change: change) }
                dataSection(state)
            } else if viewModel.loadState == .unavailable {
                AgentLoadFailure { Task { await viewModel.load() } }
            } else {
                AgentSettingsSkeleton()
            }
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.sm)
        .padding(.bottom, MeeshySpacing.xxl)
    }

    private func change(_ change: AgentSettingsChange) {
        Task { await viewModel.change(change) }
    }

    // MARK: - Activer, écrire

    private func switchSection(_ state: AgentAssistantState) -> some View {
        SettingsCard(tint: MeeshyColors.brandPrimaryHex) {
            SettingsRow(
                icon: AgentWording.iconName,
                title: AgentWording.switchTitle,
                subtitle: state.granted ? AgentWording.switchOn : AgentWording.switchOff,
                color: MeeshyColors.brandPrimaryHex
            ) {
                Toggle("", isOn: Binding(get: { state.granted }, set: { on in Task { await viewModel.toggle(on) } }))
                    .labelsHidden()
                    .tint(MeeshyColors.brandPrimary)
                    .disabled(!viewModel.canSwitch)
                    .accessibilityLabel(AgentWording.switchTitle)
                    .accessibilityIdentifier("agent.switch")
            }
            if !state.available {
                AgentLine(text: state.granted ? AgentWording.downWhileOn : AgentWording.notOpenYet, systemImage: "info.circle")
                    .accessibilityIdentifier("agent.unavailable")
            }
            if state.granted {
                AgentLine(text: AgentWording.quota(state.quota), systemImage: "bubble.left.and.text.bubble.right")
                    .accessibilityIdentifier("agent.quota")
                writeButton
            }
        }
    }

    private var writeButton: some View {
        Button { Task { await viewModel.write() } } label: {
            Label(AgentWording.write, systemImage: "square.and.pencil")
                .font(.headline)
                .frame(maxWidth: .infinity, minHeight: MeeshyControlSize.tapTarget)
        }
        .buttonStyle(.borderedProminent)
        .tint(MeeshyColors.brandPrimary)
        .disabled(!viewModel.canWrite)
        .padding(MeeshySpacing.md)
        .accessibilityIdentifier("agent.write")
    }

    // MARK: - Ce qui part, oublier

    private func dataSection(_ state: AgentAssistantState) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            SettingsSectionHeader(title: AgentWording.dataSection, icon: "hand.raised.fill", color: MeeshyColors.infoHex)
            SettingsCard(tint: MeeshyColors.infoHex) {
                MeeshyNoteList(items: AgentDisclosure.items(provider: state.provider), size: .compact)
                    .padding(MeeshySpacing.md)
            }
            if state.conversationId != nil { forgetButton }
        }
    }

    private var forgetButton: some View {
        Button(role: .destructive) { isForgetConfirmationPresented = true } label: {
            Label(AgentWording.forget, systemImage: "trash")
                .frame(maxWidth: .infinity, minHeight: MeeshyControlSize.tapTarget)
        }
        .disabled(viewModel.isForgetting)
        .accessibilityIdentifier("agent.forget")
    }
}

/// Ce qui part, vers qui, et comment l'arrêter : les mêmes phrases dans l'accord et dans l'écran.
enum AgentDisclosure {
    static func items(provider: String?) -> [MeeshyNoteItem] {
        [
            MeeshyNoteItem(systemImage: "paperplane", text: AgentWording.dataSent(to: provider)),
            MeeshyNoteItem(systemImage: "eye.slash", text: AgentWording.dataMasked),
            MeeshyNoteItem(systemImage: "lock", text: AgentWording.dataOnlyThis),
            MeeshyNoteItem(systemImage: "exclamationmark.bubble", text: AgentWording.dataMistakes),
            MeeshyNoteItem(systemImage: "hand.raised", text: AgentWording.dataWithdraw),
        ]
    }
}

/// Le texte d'accord, lu AVANT d'accepter : rien n'est coché d'avance, et refermer la feuille ne vaut pas accord.
struct AgentConsentSheet: View {
    let provider: String?
    let accept: () -> Void
    let cancel: () -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: MeeshySpacing.lg) {
                    Image(systemName: AgentWording.iconName)
                        .font(.largeTitle)
                        .foregroundStyle(MeeshyColors.brandPrimary)
                        .accessibilityHidden(true)
                    Text(AgentWording.consentTitle)
                        .font(.title2.weight(.bold))
                        .accessibilityAddTraits(.isHeader)
                    MeeshyNoteList(items: AgentDisclosure.items(provider: provider))
                }
                .padding(MeeshySpacing.xl)
            }
            .safeAreaInset(edge: .bottom) {
                VStack(spacing: MeeshySpacing.sm) {
                    Button(action: accept) {
                        Text(AgentWording.consentAccept)
                            .font(.headline)
                            .frame(maxWidth: .infinity, minHeight: MeeshyControlSize.tapTarget)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(MeeshyColors.brandPrimary)
                    .accessibilityIdentifier("agent.consent.accept")
                    Button(action: cancel) {
                        Text(AgentWording.consentCancel)
                            .frame(maxWidth: .infinity, minHeight: MeeshyControlSize.tapTarget)
                    }
                    .accessibilityIdentifier("agent.consent.cancel")
                }
                .padding(MeeshySpacing.lg)
                .background(.bar)
            }
        }
        .accessibilityIdentifier("agent.consent.sheet")
    }
}
