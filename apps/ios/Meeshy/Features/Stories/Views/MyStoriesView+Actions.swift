import SwiftUI
import MeeshySDK
import MeeshyUI
import os

extension MyStoriesView {
    // MARK: Actions

    /// `EXCEPT` / `ONLY` demandent une sélection d'utilisateurs — le picker
    /// s'ouvre pré-coché sur la sélection actuelle. Les autres modes partent
    /// directement au serveur.
    func selectVisibility(_ mode: PostVisibility, for story: StoryItem) {
        switch StoryVisibilityMenuResolver.route(to: mode, current: story.visibility) {
        case .ignored:
            return
        case .openAudiencePicker:
            audienceTarget = AudienceTarget(story: story, mode: mode)
        case .applyDirectly(let userIds):
            applyVisibility(mode, for: story, userIds: userIds)
        }
    }

    /// `userIds` n'est PAS optionnel : ce chemin envoie toujours une liste, y
    /// compris vide, pour que le serveur nettoie une audience orpheline plutôt
    /// que de conserver l'ancienne (`nil` serait omis du JSON — voir
    /// `StoryVisibilityMenuResolver.Route.applyDirectly`).
    func applyVisibility(_ mode: PostVisibility, for story: StoryItem, userIds: [String]) {
        HapticFeedback.medium()
        Task {
            let ok = await viewModel.applyVisibility(
                storyId: story.id, visibility: mode.rawValue, userIds: userIds)
            if ok {
                FeedbackToastManager.shared.showSuccess(
                    String(localized: "story.mine.visibility.success", defaultValue: "Visibilité mise à jour"))
            } else {
                FeedbackToastManager.shared.showError(
                    String(localized: "story.mine.visibility.error", defaultValue: "Échec de la mise à jour"))
            }
        }
    }

    func delete(_ story: StoryItem) {
        Task {
            let ok = await viewModel.deleteStory(storyId: story.id)
            await MainActor.run {
                if ok {
                    FeedbackToastManager.shared.showSuccess(
                        String(localized: "story.mine.delete.success", defaultValue: "Story supprimée"))
                } else {
                    FeedbackToastManager.shared.showError(
                        String(localized: "story.mine.delete.error", defaultValue: "Échec de la suppression"))
                }
            }
        }
    }

    func bulkDelete() {
        let ids = selectedStoryIDs
        Task {
            var failures = 0
            for id in ids {
                let ok = await viewModel.deleteStory(storyId: id)
                if !ok { failures += 1 }
            }
            await MainActor.run {
                // Retire uniquement les ids traités : si l'utilisateur a
                // sélectionné une nouvelle story pendant les appels réseau,
                // cette sélection survit au lieu d'être effacée en silence.
                selectedIDs.subtract(ids)
                if selectedIDs.isEmpty { isSelecting = false }
                if failures == 0 {
                    FeedbackToastManager.shared.showSuccess(
                        String(localized: "story.mine.delete.selected.success", defaultValue: "Stories supprimées"))
                } else {
                    FeedbackToastManager.shared.showError(
                        String(localized: "story.mine.delete.selected.error",
                               defaultValue: "\(failures) suppression(s) ont échoué"))
                }
            }
        }
    }

    func repost(_ story: StoryItem) {
        guard !isReposting else { return }
        isReposting = true
        HapticFeedback.medium()
        Task {
            do {
                // `POST /posts/:id/republish` : la MÊME story repart avec une
                // date de publication fraîche et un engagement remis à zéro.
                // L'ancien chemin `repost` échouait STRUCTURELLEMENT ici :
                // 404 sur toute story expirée (le repost refuse un original
                // périmé) et 403 sur toute story FRIENDS (le repost exige
                // PUBLIC) — le toast d'échec était le comportement nominal.
                let post = try await StoryService.shared.republish(storyId: story.id)
                await MainActor.run {
                    isReposting = false
                    viewModel.applyRepublishedStory(post)
                    FeedbackToastManager.shared.showSuccess(
                        String(localized: "story.mine.repost.success", defaultValue: "Story repartagée"))
                }
            } catch {
                await MainActor.run {
                    isReposting = false
                    FeedbackToastManager.shared.showError(
                        String(localized: "story.mine.repost.error", defaultValue: "Échec du repartage"))
                }
            }
        }
    }

    // MARK: - Comments

    /// Résout le `FeedPost` derrière une story pour alimenter la sheet de
    /// commentaires des posts. Cache d'abord — une story fraîchement listée
    /// est déjà dans `StoryService.cachedPost`, inutile de payer un
    /// aller-retour réseau pour l'ouvrir.
    func openComments(for story: StoryItem) {
        guard !isResolvingComments else { return }
        let preferred = ReaderPrism.resolve(for: AuthManager.shared.currentUser)
        let cached = StoryService.shared.cachedPost(id: story.id)
        if MyStoriesCommentsResolver.shouldUseCache(cachedPost: cached), let cached {
            commentTarget = MyStoriesCommentTarget(post: cached.toFeedPost(preferredLanguages: preferred))
            return
        }
        isResolvingComments = true
        Task {
            do {
                let post = try await StoryService.shared.fetchPost(id: story.id)
                commentTarget = MyStoriesCommentTarget(post: post.toFeedPost(preferredLanguages: preferred))
            } catch {
                Logger.stories.error(
                    "openComments failed for \(story.id, privacy: .public): \(error.localizedDescription, privacy: .public)")
                FeedbackToastManager.shared.showError(
                    String(localized: "story.mine.comments.error", defaultValue: "Commentaires indisponibles"))
            }
            isResolvingComments = false
        }
    }

    // MARK: - Failed publish history actions

    /// Libellé unique de « Reprendre » (bouton de ligne, menu contextuel,
    /// action VoiceOver) — trois surfaces, une seule chaîne.
    static var resumeActionTitle: String {
        String(localized: "story.mine.failed.resume", defaultValue: "Reprendre")
    }

    /// Incrément 5 — « Reprendre » : convertit l'échec en brouillon éditable
    /// (orchestration dans `StoryViewModel.resumeFailedItem` : médias copiés
    /// et persistance VÉRIFIÉE avant tout retrait de l'item), puis route vers
    /// le composer par le MÊME chemin différé que les brouillons
    /// (`onResumeDraft` → followUp de la sheet → `openComposer(resumingDraftId:)`)
    /// — un fullScreenCover posé pendant que la sheet est encore ouverte
    /// entrerait en course avec elle.
    func resumeFailedItem(_ item: StoryPublishQueueItem) {
        guard !isResumingFailedItem else { return }
        isResumingFailedItem = true
        Task {
            if let draftId = await viewModel.resumeFailedItem(item) {
                draftsViewModel.reload()
                onResumeDraft(draftId)
            }
            isResumingFailedItem = false
        }
    }

    func reloadLocalQueues() async {
        draftsViewModel.reload()
        await publishService.refresh()
    }

    func cancelWaitingStory(_ item: StoryPublishQueueItem) {
        Task { await StoryWaitingCancellation.run(item, on: viewModel) { await publishService.cancelPending($0) } }
    }

    func retryFailedItem(_ item: StoryPublishQueueItem) {
        Task {
            await StoryPublishService.shared.retry(item)
        }
    }

    /// Abandons the failed item AND clears its optimistic `pending_<uuid>`
    /// placeholder from the tray/story groups — otherwise a discarded item
    /// would leave a dead row behind that never resolves (StoryViewModel only
    /// removes the placeholder on a SUCCESSFUL reconciliation).
    func discardFailedItem(_ item: StoryPublishQueueItem) {
        Task {
            await StoryPublishService.shared.discard(item)
        }
        viewModel.removeOptimisticStories(tempStoryId: item.tempStoryId)
    }
}
