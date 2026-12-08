import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI
import os

extension ThemedFeedOverlay {
    private struct LikeRESTPayload: Decodable { let liked: Bool? }

    @MainActor
    func togglePostHeart(post: FeedPost) {
        let postId = post.id
        Task {
            guard !postHeartInFlightIds.contains(postId) else { return }
            postHeartInFlightIds.insert(postId)
            defer { Task { @MainActor in postHeartInFlightIds.remove(postId) } }
            let wasLiked = postLikedIds.contains(postId)
            if wasLiked {
                postLikedIds.remove(postId)
                postLikeDelta[postId, default: 0] -= 1
            } else {
                postLikedIds.insert(postId)
                postLikeDelta[postId, default: 0] += 1
            }
            do {
                try await withTaskTimeout(seconds: TaskTimeoutDefaults.socialReaction) {
                    if wasLiked {
                        _ = try await SocialSocketManager.shared.removePostReaction(
                            postId: postId, emoji: StoryViewerView.heartEmoji
                        )
                    } else {
                        _ = try await SocialSocketManager.shared.addPostReaction(
                            postId: postId, emoji: StoryViewerView.heartEmoji
                        )
                    }
                }
            } catch {
                // REST fallback: only rollback if REST also fails.
                let ok = await postLikeViaREST(postId: postId, like: !wasLiked)
                if !ok {
                    if wasLiked {
                        postLikedIds.insert(postId)
                        postLikeDelta[postId, default: 0] += 1
                    } else {
                        postLikedIds.remove(postId)
                        postLikeDelta[postId, default: 0] -= 1
                    }
                }
            }
        }
    }

    private func postLikeViaREST(postId: String, like: Bool) async -> Bool {
        do {
            let _: APIResponse<LikeRESTPayload> = try await APIClient.shared.request(
                PostsEndpoint.byPostIdLike(postId: postId),
                method: like ? "POST" : "DELETE"
            )
            return true
        } catch { DailyGestureLimitNotice.surface(error); return false }
    }

    /// Hydrates `postBookmarkedIds` from the shared "bookmarks" cache so the
    /// filled icon shows up correctly on first render — symmetric with the
    /// FeedView helper. Cache-first; on empty/expired triggers a background
    /// refresh so the next mount is hydrated.
    func hydrateBookmarkSeeding() async {
        let cached = await CacheCoordinator.shared.feed.load(for: "bookmarks")
        let bookmarks: [FeedPost]
        switch cached {
        case .fresh(let v, _), .stale(let v, _):
            bookmarks = v
        case .expired, .empty:
            Task(priority: .utility) {
                do {
                    let resp = try await PostService.shared.getBookmarks(cursor: nil, limit: 50)
                    let langs = ReaderPrism.resolve(for: AuthManager.shared.currentUser)
                    let posts = resp.data.map { $0.toFeedPost(preferredLanguages: langs) }
                    await bestEffort("rootViewComponents.feed.saveBookmarks", category: .cache) { try await CacheCoordinator.shared.feed.save(posts, for: "bookmarks") }
                    await MainActor.run {
                        for p in posts where !postBookmarkInFlightIds.contains(p.id) {
                            postBookmarkedIds.insert(p.id)
                        }
                    }
                } catch {
                    Logger.network.error("bookmarks refresh failed: \(error.localizedDescription)")
                }
            }
            return
        }
        for p in bookmarks where !postBookmarkInFlightIds.contains(p.id) {
            postBookmarkedIds.insert(p.id)
        }
    }

    @MainActor
    func togglePostBookmark(postId: String) {
        guard !postBookmarkInFlightIds.contains(postId) else { return }
        let wasBookmarked = postBookmarkedIds.contains(postId)
        if wasBookmarked {
            postBookmarkedIds.remove(postId)
            postBookmarkDelta[postId, default: 0] -= 1
        } else {
            postBookmarkedIds.insert(postId)
            postBookmarkDelta[postId, default: 0] += 1
        }
        postBookmarkInFlightIds.insert(postId)
        // L'écrivain unique (#15994) : envoi, cache des favoris, toasts. La
        // carte se lit DANS le `Task`, sur le MainActor : un `post:updated`
        // peut l'avoir remplacée entre le toucher et l'écriture du cache.
        Task {
            defer { postBookmarkInFlightIds.remove(postId) }
            let shown = viewModel.posts.first(where: { $0.id == postId })
            await PostBookmarkWriter().write(bookmarked: !wasBookmarked, postId: postId, post: shown, onRejected: {
                if wasBookmarked {
                    postBookmarkedIds.insert(postId)
                    postBookmarkDelta[postId, default: 0] += 1
                } else {
                    postBookmarkedIds.remove(postId)
                    postBookmarkDelta[postId, default: 0] -= 1
                }
            })
        }
    }

    @MainActor
    func togglePostRepost(postId: String) {
        guard !postRepostInFlightIds.contains(postId) else { return }
        postRepostedIds.insert(postId)
        postRepostDelta[postId, default: 0] += 1
        postRepostInFlightIds.insert(postId)
        // L'instantané se prend AVANT d'ouvrir le `Task`, donc dans le tour de
        // boucle du tap : cette fonction est déjà `@MainActor`, mais un `Task`
        // ne s'exécute pas au tap — il s'ENFILE. Lire la carte à l'intérieur
        // laissait au socket un tour de boucle pour la retirer de
        // `viewModel.posts` ; `cardType` rendait alors `nil`, le gateway
        // repliait sur `POST` (`?? PostType.POST`) et une story repartagée
        // devenait un post permanent. Le `Task` reçoit une cible déjà
        // résolue : il n'a plus de lecture à faire.
        let carte = viewModel.posts.first(where: { $0.id == postId })
        let cible = RepostTargeting.target(
            cardId: postId, cardType: carte?.type,
            repostOfId: carte?.repost?.id,
            originalRepostOfId: carte?.repost?.originalRepostOfId
        )
        Task {
            defer { Task { @MainActor in postRepostInFlightIds.remove(postId) } }
            do {
                try await RepostPublisher.shared.publish(
                    .simple(postId: cible.postId, targetType: cible.targetType, visibility: nil)
                )
                FeedbackToastManager.shared.showSuccess(String(localized: "post.repost.label", defaultValue: "Repartage"))
            } catch {
                postRepostedIds.remove(postId)
                postRepostDelta[postId, default: 0] -= 1
                FeedbackToastManager.shared.showError(PostAvailabilityNotice.message(for: error, otherwise: String(localized: "feed.repost.error", defaultValue: "Erreur lors du repost")))
            }
        }
    }

    /// « Envoyer » (#21306) : le ⋯ d'un post ouvre la vue d'envoi Meeshy, d'où
    /// l'on partage aussi hors de Meeshy (« Partager »), enregistre et copie.
    @MainActor
    func sendPost(postId: String) {
        guard let post = viewModel.posts.first(where: { $0.id == postId }) else { return }
        HapticFeedback.light()
        sentPost = SharedContentWrapper.publication(post)
    }
}
