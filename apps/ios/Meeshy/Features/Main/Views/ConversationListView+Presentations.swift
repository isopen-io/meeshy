import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Présentations de la liste

/// Les feuilles que la liste ouvre vers d'AUTRES écrans : informations de la
/// conversation, invitation, composeur de mood, parrainage, lien raccourci.
/// Les cibles et les booléens de présentation restent à la liste, qui les
/// arme ; ce modificateur ne fait que les monter.
struct ConversationListCreationSheets: ViewModifier {
    @Binding var sheetTargets: ConversationListSheetTargets
    @Binding var showStatusComposer: Bool
    @Binding var showCreateAffiliate: Bool
    @Binding var showCreateTrackingLink: Bool
    @EnvironmentObject private var statusViewModel: StatusViewModel
    @Environment(\.routerCommands) private var router

    func body(content: Content) -> some View {
        content
            .sheet(item: $sheetTargets.info) { conversation in
                ConversationInfoSheet(
                    conversation: conversation,
                    accentColor: conversation.accentColor, messages: [],
                    mediaHubActions: ConversationMediaHubActions(goToMessage: { sheetTargets.info = nil; router.navigateToConversation(conversation, highlightMessageId: $0) }))
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
            }
            .sheet(item: $sheetTargets.settings) { conversation in
                ConversationSettingsView(
                    conversation: conversation,
                    currentUserRole: ConversationRowMenuCapabilities.settingsRole(of: conversation, currentUser: AuthManager.shared.currentUser),
                    onUpdated: { _ in sheetTargets.settings = nil },
                    onLeft: { sheetTargets.settings = nil },
                    onOpenConversation: { id in
                        sheetTargets.settings = nil
                        NotificationCenter.default.post(name: .meeshyNavigateToConversation, object: id)
                    }
                )
                .closesForConversationOpening(.sheet)
                .presentationDragIndicator(.visible)
            }
            .sheet(item: $sheetTargets.inviteSheet) { conversation in
                InviteFriendsSheet(conversation: conversation)
                    .closesForConversationOpening(.sheet)
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            }
            // Lot 4.6 — LA feuille des trois déclencheurs de cette vue (le rail
            // Lentille, le tray classique, l'accès rapide « Poser un mood ») monte
            // le MEUBLE. Une seule feuille pour les trois, comme avant : c'est le
            // booléen de présentation que `ScrollPillStateTests` compte à trois
            // écritures — le nommer ici en toutes lettres l'aurait fait quatre pour
            // toute garde qui ne retire pas les commentaires.
            .sheet(isPresented: $showStatusComposer) {
                MoodComposerDoor(
                    intent: ComposerIntent(origin: .moodChip),
                    seed: nil,
                    viewModel: statusViewModel
                )
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            }
            .sheet(isPresented: $showCreateAffiliate) {
                AffiliateCreateView { _ in }
                    .closesForConversationOpening(.sheet)
                    .presentationDetents([.medium])
                    .presentationDragIndicator(.visible)
            }
            .sheet(isPresented: $showCreateTrackingLink) {
                CreateTrackingLinkView { _ in }
                    .closesForConversationOpening(.sheet)
            }
    }
}

/// Le verrou, le code maître, le renommage, l'aperçu du widget et la
/// recherche globale : les présentations modales qui suivent le menu
/// contextuel de la liste.
struct ConversationListModalPresentations: ViewModifier {
    @Binding var sheetTargets: ConversationListSheetTargets
    @Binding var lockSheetMode: ConversationLockSheet.Mode
    @Binding var showNoMasterPinAlert: Bool
    @Binding var renameText: String
    @Binding var showWidgetPreview: Bool
    @Binding var showGlobalSearch: Bool
    let onSelect: (Conversation) -> Void
    let onNewConversation: (() -> Void)?
    @EnvironmentObject private var conversationViewModel: ConversationListViewModel
    @Environment(\.routerCommands) private var routerCommands
    @Environment(\.meeshyRouter) private var meeshyRouter

    private var theme: ThemeManager { ThemeManager.shared }

    func body(content: Content) -> some View {
        content
            .sheet(item: $sheetTargets.lockSheet, onDismiss: presentUnlockedInfo) { conversation in
                ConversationLockSheet(
                    mode: lockSheetMode,
                    conversationId: conversation.id,
                    conversationName: conversation.name,
                    onSuccess: { lockSheetSucceeded(for: conversation) }
                )
                .closesForConversationOpening(.sheet)
                .environmentObject(theme)
            }
            .alert(String(localized: "conversation.list.master_pin_required.title", bundle: .main), isPresented: $showNoMasterPinAlert) {
                Button(String(localized: "conversation.list.master_pin_required.configure", bundle: .main), role: .none) { SettingsFocusRequest.shared.request(.masterPin); routerCommands.push(.settings) }
                Button(String(localized: "common.cancel", bundle: .main), role: .cancel) {}
            } message: {
                Text(String(localized: "conversation.list.master_pin_required.message", bundle: .main))
            }
            .alert(
                String(localized: "conversation.rename.title", defaultValue: "Renommer la conversation", bundle: .main),
                isPresented: Binding(
                    get: { sheetTargets.rename != nil },
                    set: { if !$0 { sheetTargets.rename = nil } }
                )
            ) {
                TextField(String(localized: "conversation.rename.placeholder", defaultValue: "Nom", bundle: .main), text: $renameText)
                Button(String(localized: "common.save", defaultValue: "Enregistrer", bundle: .main)) {
                    if let target = sheetTargets.rename {
                        Task { await conversationViewModel.renameConversation(conversationId: target.id, title: renameText) }
                    }
                    sheetTargets.rename = nil
                }
                Button(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main), role: .cancel) {
                    sheetTargets.rename = nil
                }
            }
            // Quitter — confirmé, comme depuis la fiche de la conversation ; le
            // départ suit le flux existant (`ConversationStore`, `.leave`).
            .alert(
                String(localized: "conversation.info.leave.title", defaultValue: "Quitter la conversation", bundle: .main),
                isPresented: Binding(
                    get: { sheetTargets.leaveTarget != nil },
                    set: { if !$0 { sheetTargets.leaveTarget = nil } }
                ),
                presenting: sheetTargets.leaveTarget
            ) { conversation in
                Button(String(localized: "conversation.info.leave.confirm", defaultValue: "Quitter", bundle: .main), role: .destructive) {
                    HapticFeedback.heavy()
                    leave(conversation)
                }
                Button(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main), role: .cancel) {}
            } message: { _ in
                Text(String(localized: "conversation.info.leave.message", defaultValue: "Vous ne recevrez plus de messages ; votre historique reste lisible.", bundle: .main))
            }
            .modifier(ConversationObsoleteConfirmation(target: $sheetTargets.obsoleteTarget, list: conversationViewModel))
            .sheet(item: $sheetTargets.reportTarget) { conversation in
                ReportMessageSheet(
                    accentColor: conversation.accentColor,
                    title: String(localized: "report.conversation.title", defaultValue: "Pourquoi signalez-vous cette conversation ?", bundle: .main)
                ) { type, reason in
                    report(conversation, type: type, reason: reason)
                }
                .closesForConversationOpening(.sheet)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
            }
            .relayingMeeshyRouter(meeshyRouter) { content, router in content.sheet(isPresented: $showWidgetPreview) {
                WidgetPreviewView(onNewConversation: onNewConversation)
                    .environmentObject(conversationViewModel)
                    .modifier(MeeshyRouterInjection(router: router))
                    .closesForConversationOpening(.sheet)
                    .presentationDetents([.large])
                    .presentationDragIndicator(.visible)
            }
            .modifier(GlobalSearchCoverHost(isPresented: $showGlobalSearch, conversationViewModel: conversationViewModel, router: router)) }
    }

    /// Protégé, le chat vient de quitter la liste : on dit où (#26776). Ouvert, il mène là où on allait.
    private func lockSheetSucceeded(for conversation: Conversation) {
        if case .lockConversation = lockSheetMode {
            FeedbackToastManager.shared.showSuccess(ConversationShelfCopy.protectedNow(conversation.displayName, byCode: ConversationLockManager.shared.asksProtectedCode))
        }
        if case .moveToKernel = lockSheetMode { return ConversationKernelMove.finish(conversation.id, name: conversation.displayName) }
        guard case .openConversation = lockSheetMode else { return }
        if sheetTargets.infoAfterUnlock { return admitInfo(of: conversation) }
        if sheetTargets.searchAfterUnlock { routerCommands.armSearch() }
        sheetTargets.searchAfterUnlock = false
        onSelect(conversation)
    }

    /// Le PIN accordé vaut UNE ouverture (#11386) : les détails la consomment,
    /// pour qu'aucun laissez-passer ne survive à côté d'eux et n'ouvre le fil.
    private func admitInfo(of conversation: Conversation) {
        sheetTargets.infoAfterUnlock = false
        guard ConversationLockManager.shared.admitsOpening(conversation.id) else { return }
        sheetTargets.unlockedInfo = conversation
    }

    /// La feuille de verrou est fermée : les détails admis s'ouvrent. Un PIN
    /// abandonné n'a rien admis, et ne laisse rien armé derrière lui.
    private func presentUnlockedInfo() {
        sheetTargets.infoAfterUnlock = false
        guard let conversation = sheetTargets.unlockedInfo else { return }
        sheetTargets.unlockedInfo = nil
        sheetTargets.info = conversation
    }

    private func leave(_ conversation: Conversation) {
        let viewModel = conversationViewModel
        Task {
            do {
                try await viewModel.store.apply(.leave, for: conversation.id)
                viewModel.conversationLeavesDetail.send(conversation.id)
            } catch {
                FeedbackToastManager.shared.showError(String(localized: "conversation.info.leave.error", defaultValue: "Erreur lors du départ de la conversation", bundle: .main))
            }
        }
    }

    private func report(_ conversation: Conversation, type: String, reason: String?) {
        Task { @MainActor in
            do {
                try await ReportService.shared.reportConversation(conversationId: conversation.id, reportType: type, reason: reason)
                FeedbackToastManager.shared.showSuccess(String(localized: "conversation.report.success", defaultValue: "Conversation signalée", bundle: .main))
            } catch {
                FeedbackToastManager.shared.showError(String(localized: "conversation.report.error", defaultValue: "Erreur lors du signalement", bundle: .main))
            }
            sheetTargets.reportTarget = nil
        }
    }
}
