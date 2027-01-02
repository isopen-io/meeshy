import Foundation
import MeeshySDK

/// Ce que le lecteur de stories fait de la story d'un AUTRE ou de la sienne :
/// la supprimer / la retirer (motif optionnel), ou changer sa visibilité.
struct StoryWithdrawalActions {
    /// Les deux gestes visent la story du MENU touché : le lecteur a pu avancer
    /// pendant que la feuille du motif était ouverte (#26974).
    let delete: (_ story: StoryItem?, _ reason: String?) -> Void
    let changeAudience: (_ story: StoryItem, _ change: PublicationAudienceChange) -> Void
    /// « Désactiver / Réactiver les commentaires » (#16541) — `nil` quand le
    /// lecteur n'est ni l'auteur ni la modération.
    var toggleComments: (() -> Void)? = nil
}

/// **La modération rend PRIVÉE la story d'un autre** (#11535), comme la console
/// web. Pour qui agit, elle quitte le lecteur et le plateau comme une story
/// supprimée ; refusée par la passerelle (rang de l'auteur, réseau), rien ne
/// bouge et le retour le dit.
@MainActor
enum StoryPrivatization {

    /// Privée, la story quitte le lecteur ; un autre niveau change sur place.
    static func apply(
        _ change: PublicationAudienceChange, to story: StoryItem,
        viewModel: StoryViewModel, dismiss: @escaping () -> Void
    ) {
        Task {
            guard change.level == .private else { return await changeAudience(of: story, change, in: viewModel) }
            let applied = await run(storyId: story.id, change, viewModel: viewModel)
            guard applied else { return HapticFeedback.error() }
            HapticFeedback.success()
            dismiss()
        }
    }

    static func changeAudience(
        of story: StoryItem, _ change: PublicationAudienceChange, in stories: StoryViewModel,
        with service: any PublicationAudienceServiceProviding = PublicationAudienceService()
    ) async {
        await PublicationAudienceModeration.run(postId: story.id, current: story.visibility, change: change, service: service) { served in
            if StoryTrayRules.mutateStory(postId: story.id, in: &stories.storyGroups, { $0.visibility = served }) {
                stories.persistStoryCache()
            }
        }
    }

    static func run(storyId: String, _ change: PublicationAudienceChange, viewModel: StoryViewModel,
                    with service: any PublicationAudienceServiceProviding = PublicationAudienceService()) async -> Bool {
        do {
            try await makePrivateRemotely(storyId: storyId, reason: change.reason, with: service)
            viewModel.purgeDeadStories(deletedIds: [storyId], includingExpired: false)
            FeedbackToastManager.shared.showSuccess(PublicationWithdrawal.madePrivateText(tellsAuthor: change.tellsAuthor))
            return true
        } catch {
            FeedbackToastManager.shared.showError(PublicationWithdrawal.makePrivateFailedText)
            return false
        }
    }

    /// Même frontière `@concurrent` que `StoryViewModel.deleteRemotely` : la
    /// purge retombe sur le main quoi que fasse la chaîne réseau.
    @concurrent
    nonisolated static func makePrivateRemotely(
        storyId: String, reason: String?,
        with service: any PublicationAudienceServiceProviding
    ) async throws {
        _ = try await service.setAudience(postId: storyId, level: "PRIVATE", reason: reason)
    }
}
