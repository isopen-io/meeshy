import SwiftUI
import Combine
import os
import MeeshySDK
import MeeshyUI

extension FeedView {
    // MARK: - Post Heart Seeding (Prisme Linguistique — reaction state)

    /// Seeds the liked ids from a batch of posts using `post.isLiked` (which the SDK
    /// derives from `APIPost.currentUserReactions`/`isLikedByMe`). Called on initial
    /// load and when new pages arrive. Existing optimistic state is preserved: a post
    /// already liked due to an in-flight toggle is not overwritten.
    static func computePostLikedIds(from posts: [FeedPost]) -> Set<String> {
        FeedPostEngagementState.likedPostIds(in: posts)
    }

    // MARK: - Post Bookmark Seeding

    /// Hydrates the bookmarked ids from the shared "bookmarks" cache so the
    /// filled icon shows up correctly on first render for posts the user has
    /// already bookmarked. Cache-first, never hits the network — the actual
    /// bookmarks list is refreshed by `BookmarksViewModel` when the user
    /// opens the Favoris tab. Preserves any optimistic state already in
    /// flight by only inserting new IDs.
    func hydrateBookmarkSeeding() async {
        guard let bookmarks = await FeedPostEngagementRequests.cachedBookmarks() else {
            // Fire-and-forget a background refresh so the next render is
            // hydrated correctly without blocking the current mount.
            Task(priority: .utility) {
                if let posts = await FeedPostEngagementRequests.refreshBookmarksCache() {
                    engagement.seedBookmarks(posts)
                }
            }
            return
        }
        engagement.seedBookmarks(bookmarks)
    }

    // MARK: - Post Heart Toggle (socket-driven)

    @MainActor
    private func togglePostHeart(post: FeedPost) {
        let postId = post.id
        Task {
            guard !engagement.heartInFlightIds.contains(postId) else { return }
            engagement.heartInFlightIds.insert(postId)
            defer {
                Task { @MainActor in
                    engagement.heartInFlightIds.remove(postId)
                }
            }
            let wasLiked = engagement.likedIds.contains(postId)
            // Optimistic update
            if wasLiked {
                engagement.likedIds.remove(postId)
                engagement.likeDelta[postId, default: 0] -= 1
            } else {
                engagement.likedIds.insert(postId)
                engagement.likeDelta[postId, default: 0] += 1
            }
            do {
                // A6 — hard timeout so the heart-in-flight set never leaks
                // if SocialSocketManager hangs (no server reply, dead
                // socket, etc.). Budget owned by TaskTimeoutDefaults.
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
            } catch where DailyGestureLimit.from(error) != nil { // #9571 : terminale, ni REST ni file
                engagement.rollbackHeart(postId: postId, wasLiked: wasLiked)
                DailyGestureLimitNotice.surface(error)
            } catch {
                // REST fallback when the socket fails (noSocket, timeout,
                // gateway hiccup). Mirrors the SocialSocketManager call but
                // hits the persisted `POST/DELETE /posts/:id/like` route.
                let restOK = await FeedPostEngagementRequests.postReactionViaREST(postId: postId, like: !wasLiked)
                if !restOK {
                    // Both the live socket call and the REST fallback failed —
                    // most commonly because the device is offline. Durably
                    // enqueue the toggle (existing `.toggleLikePost` outbox
                    // kind, same one `FeedViewModel.likePost` already uses)
                    // instead of silently rolling back and losing the like —
                    // the OutboxDispatcher replays it on reconnect and the
                    // canonical `post:liked`/`post:unliked` broadcast handled
                    // above reconciles the liked ids/delta once it lands.
                    let cmid = ClientMutationId.generate()
                    do {
                        let payload = ToggleLikePostPayload(
                            clientMutationId: cmid,
                            postId: postId,
                            liked: !wasLiked
                        )
                        try await OfflineQueue.shared.enqueue(.toggleLikePost, payload: payload, conversationId: nil)

                        // Roll back the optimistic toggle if the outbox exhausts
                        // its retry budget (server permanently rejects). Mirrors
                        // `FeedViewModel.likePost`'s `observeOutcome` — without
                        // this, a permanently-failing like/unlike stays stuck in
                        // the UI forever: no `post:liked`/`post:unliked` broadcast
                        // will ever arrive for a mutation the outbox gave up on,
                        // and the feed re-seed explicitly skips posts with a live
                        // like delta.
                        observePostLikeOutcome(cmid: cmid, postId: postId, wasLiked: wasLiked)
                    } catch {
                        // The outbox itself refused the row (pool not
                        // configured, encoding failure) — only now is rolling
                        // back the optimistic UI honest.
                        engagement.rollbackHeart(postId: postId, wasLiked: wasLiked)
                    }
                }
            }
        }
    }

    /// Subscribes to `OfflineQueue.shared.outcomeStream(for: cmid)` and rolls
    /// the optimistic like/unlike back to its pre-toggle state if the row is
    /// escalated to `.exhausted` (retry budget spent — the server permanently
    /// rejected it). `.applied` is a no-op: the optimistic state is already
    /// final. Same rollback arithmetic as the synchronous enqueue-refusal
    /// catch above, since both restore the identical pre-toggle snapshot.
    private func observePostLikeOutcome(cmid: String, postId: String, wasLiked: Bool) {
        Task { @MainActor in
            let stream = await OfflineQueue.shared.outcomeStream(for: cmid)
            for await event in stream {
                if case .exhausted = event {
                    engagement.rollbackHeart(postId: postId, wasLiked: wasLiked)
                    FeedbackToastManager.shared.showError(DailyGestureLimitNotice.exhaustedText(clientMutationId: cmid)
                        ?? String(localized: "feed.like.error", defaultValue: "Impossible d'aimer la publication", bundle: .main)
                    )
                }
            }
        }
    }

    // MARK: - Bookmark / Repost / Share toggles (optimistic, ViewModel-backed)

    @MainActor
    private func togglePostBookmark(postId: String) {
        guard !engagement.bookmarkInFlightIds.contains(postId) else { return }
        let wasBookmarked = engagement.bookmarkedIds.contains(postId)
        // Optimistic flip — UI changes instantly, network confirms after.
        if wasBookmarked {
            engagement.bookmarkedIds.remove(postId)
            engagement.bookmarkDelta[postId, default: 0] -= 1
        } else {
            engagement.bookmarkedIds.insert(postId)
            engagement.bookmarkDelta[postId, default: 0] += 1
        }
        engagement.bookmarkInFlightIds.insert(postId)
        // L'écrivain unique (#15994) : envoi, cache des favoris, toasts. La
        // carte se lit DANS le `Task`, sur le MainActor : un `post:updated`
        // peut l'avoir remplacée entre le toucher et l'écriture du cache.
        Task {
            defer { engagement.bookmarkInFlightIds.remove(postId) }
            let shown = viewModel.posts.first(where: { $0.id == postId })
            await PostBookmarkWriter().write(bookmarked: !wasBookmarked, postId: postId, post: shown, onRejected: {
                if wasBookmarked {
                    engagement.bookmarkedIds.insert(postId)
                    engagement.bookmarkDelta[postId, default: 0] += 1
                } else {
                    engagement.bookmarkedIds.remove(postId)
                    engagement.bookmarkDelta[postId, default: 0] -= 1
                }
            })
        }
    }

    @MainActor
    private func togglePostRepost(postId: String) {
        guard !engagement.repostInFlightIds.contains(postId) else { return }
        // Reposts are append-only on the backend — the optimistic state
        // only persists if the server confirmed the create. Bypass the
        // ViewModel call because it swallows errors via Toast and leaves
        // no signal we can rollback against.
        engagement.repostedIds.insert(postId)
        engagement.repostDelta[postId, default: 0] += 1
        engagement.repostInFlightIds.insert(postId)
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
            defer {
                Task { @MainActor in
                    engagement.repostInFlightIds.remove(postId)
                }
            }
            do {
                try await RepostPublisher.shared.publish(
                    .simple(postId: cible.postId, targetType: cible.targetType, visibility: nil)
                )
                FeedbackToastManager.shared.showSuccess(String(localized: "post.repost.label", defaultValue: "Repartage"))
            } catch {
                engagement.repostedIds.remove(postId)
                engagement.repostDelta[postId, default: 0] -= 1
                FeedbackToastManager.shared.showError(PostAvailabilityNotice.message(for: error, otherwise: String(localized: "feed.repost.error", defaultValue: "Erreur lors du repost")))
            }
        }
    }

    /// « Envoyer » (#21306) : le ⋯ d'un post ouvre la vue d'envoi Meeshy, d'où
    /// l'on partage aussi hors de Meeshy (« Partager »), enregistre et copie.
    @MainActor
    private func sendPost(postId: String) {
        guard let post = viewModel.posts.first(where: { $0.id == postId }) else { return }
        sentPost = SharedContentWrapper.publication(post)
    }

    /// Ce que les cartes du fil déclenchent chez l'hôte (l'état optimiste et les
    /// présentations restent ici).
    var postRowActions: FeedPostRowActions {
        FeedPostRowActions(
            onHeart: { post in togglePostHeart(post: post) },
            onRepost: { postId in togglePostRepost(postId: postId) },
            onBookmark: { postId in togglePostBookmark(postId: postId) },
            onShare: { postId in sendPost(postId: postId) },
            onQuote: { postId in
                quoteTargetPost = viewModel.posts.first(where: { $0.id == postId })
            },
            onEdit: { post in editingPost = post },
            onOpenReelComments: { post in reelCommentsPost = post },
            onAuthorMoodTap: { userId, point in statusViewModel.moodTapHandler(for: userId)?(point) },
            moodLookup: { userId in
                (emoji: statusViewModel.statusForUser(userId: userId)?.moodEmoji,
                 tapHandler: statusViewModel.moodTapHandler(for: userId))
            },
            onViewAuthorStory: { authorId in
                storyViewerCoordinator.present(
                    StoryViewerRequest(id: authorId, startAtFirstUnviewed: true, singleGroup: true)
                )
            }
        )
    }
}
