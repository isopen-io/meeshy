import SwiftUI
import MeeshySDK
import MeeshyUI

struct CommunityDetailView: View {
    @StateObject private var viewModel: CommunityDetailViewModel

    var onSelectConversation: ((APIConversation) -> Void)?
    var onOpenSettings: ((MeeshyCommunity) -> Void)?
    var onOpenMembers: ((String) -> Void)?
    var onInvite: ((String) -> Void)?
    var onDismiss: (() -> Void)?

    @State private var showsReport = false
    /// « Ajouter au Kernel » (#26059) : une communauté se garde par son lien, rien de son contenu ne sort.
    @StateObject private var kernelKeep = MediaSaveCoordinator(exitGate: .open)

    init(communityId: String,
         arrivesThroughLink: Bool = false,
         onSelectConversation: ((APIConversation) -> Void)? = nil,
         onOpenSettings: ((MeeshyCommunity) -> Void)? = nil,
         onOpenMembers: ((String) -> Void)? = nil,
         onInvite: ((String) -> Void)? = nil,
         onDismiss: (() -> Void)? = nil) {
        _viewModel = StateObject(wrappedValue: CommunityDetailViewModel(
            communityId: communityId,
            arrivesThroughLink: arrivesThroughLink,
            reports: ReportService.shared,
            postsCache: { await CacheCoordinator.shared.feed }
        ))
        self.onSelectConversation = onSelectConversation
        self.onOpenSettings = onOpenSettings
        self.onOpenMembers = onOpenMembers
        self.onInvite = onInvite
        self.onDismiss = onDismiss
    }

    var body: some View {
        CommunityDetailScreen(
            viewModel: viewModel,
            onSelectConversation: onSelectConversation,
            onOpenSettings: onOpenSettings,
            onOpenMembers: onOpenMembers,
            onInvite: onInvite,
            onDismiss: onDismiss,
            onReport: { showsReport = true },
            hostAction: { community in
                KernelCommunityMark(community).keepAction(coordinator: kernelKeep).map {
                    CommunityHostAction(title: MessageActionVerb.keepInKernel.label,
                                        systemImage: MessageActionVerb.keepInKernel.symbol, perform: $0)
                }
            },
            settingsSheet: { community, actions in
                CommunitySettingsView(
                    community: community,
                    onUpdated: actions.onUpdated,
                    onDeleted: actions.onDeleted,
                    onLeft: actions.onLeft
                )
            },
            addChannelSheet: { onAdded in
                AddChannelSheet(communityId: viewModel.communityId, onAdded: onAdded)
            },
            postsTab: {
                CommunityPostsTab(communityId: viewModel.communityId, canPublish: viewModel.mayPublish)
            }
        )
        .mediaSaveFlow(kernelKeep)
        .sheet(isPresented: $showsReport) {
            ReportMessageSheet(
                accentColor: reportAccent,
                title: String(localized: "community.report.title", defaultValue: "Pourquoi signalez-vous cette communauté ?", bundle: .main)
            ) { type, reason in
                report(type: type, reason: reason)
            }
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
        }
    }

    private var reportAccent: String {
        guard let community = viewModel.community else { return "" }
        return community.color.isEmpty ? DynamicColorGenerator.colorForName(community.name) : community.color
    }

    /// #21974 — l'accusé est immédiat, l'issue se dit dans la langue du lecteur.
    private func report(type: String, reason: String?) {
        Task {
            let outcome = await viewModel.report(type: type, reason: reason)
            showsReport = false
            switch outcome {
            case .sent:
                FeedbackToastManager.shared.showSuccess(
                    String(localized: "report.user.success", defaultValue: "Signalement envoyé", bundle: .main))
            case .unreachable:
                FeedbackToastManager.shared.showError(
                    String(localized: "community.report.notFound", defaultValue: "Cette communauté est introuvable.", bundle: .main))
            case .failed:
                FeedbackToastManager.shared.showError(
                    String(localized: "report.user.error", defaultValue: "Impossible d'envoyer le signalement", bundle: .main))
            case .ignored:
                break
            }
        }
    }
}
