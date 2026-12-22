import SwiftUI
import Combine
import os
import MeeshySDK
import MeeshyUI

// Sorti de `RootView.swift` : l'orchestration de la révélation liquide du lecteur de réels.

extension RootView {
    // MARK: - Reels Liquid Reveal Orchestration

    /// Opens the reels overlay: animate the wavy disc 0→1 from the feed button.
    /// Two timers fire off the animation: playback starts 0.2s BEFORE the disc is
    /// full (so the reel is already running when revealed), and the mask drops at
    /// full screen (so the live `AVPlayer` surface renders instead of staying
    /// frozen under a persistent `.mask()`). Reduce Motion uses a quick cross-fade.
    /// Le lecteur de réels monté par l'overlay — sorti de `body`, qui portait
    /// ses vingt-cinq lignes d'arguments (cohésion, #15869).
    func reelsPlayer(_ launch: ReelsPresenter.Launch, safeArea: EdgeInsets) -> some View {
        ReelsPlayerView(
            seedPosts: launch.seedPosts,
            startId: launch.startId,
            commentTargetId: launch.commentId,
            commentParentTargetId: launch.parentCommentId,
            // Né d'une carte, le lecteur n'est sous aucun masque : la vidéo
            // reprend pendant qu'il grandit.
            revealCompleted: reelsRevealCompleted || (reelsPresenter.origin != .button && !reelsRevealClosing),
            safeArea: safeArea,
            onClose: { closeReels() },
            onOpenProfile: { userId, username in
                router.deepLinkProfileUser = ProfileSheetUser(userId: userId, username: username)
            },
            onOpenStory: { userId in
                storyViewerCoordinator.present(StoryViewerRequest(
                    id: userId,
                    startAtFirstUnviewed: true,
                    singleGroup: true
                ))
            },
            onOpenDetail: { postId in
                // Ferme le lecteur immersif avant de pousser le détail —
                // sinon la page se pousse SOUS l'overlay (zIndex 60) et
                // reste invisible tant que l'utilisateur ne ferme pas.
                closeReels()
                router.push(.postDetail(postId))
            },
            authorHasStory: { userId in
                storyViewModel.storyRingState(forUserId: userId) != .none
            },
            quoteHost: QuoteComposerHost(storyViewModel: storyViewModel, router: router,
                                         conversationListViewModel: conversationViewModel,
                                         statusViewModel: statusViewModel)
        )
    }

    /// Le lecteur, ou l'échec du réel qu'on n'a pas pu charger.
    @ViewBuilder
    func reelsContent(_ launch: ReelsPresenter.Launch, safeArea: EdgeInsets) -> some View {
        if let failure = launch.failure, let postId = launch.startId {
            ReelOpenFailureView(
                failure: failure,
                onRetry: {
                    await notificationNavigator.revealReelFromNotification(postId: postId, commentId: launch.commentId,
                                                     parentCommentId: launch.parentCommentId)
                },
                onClose: { closeReels() }
            )
        } else {
            reelsPlayer(launch, safeArea: safeArea)
        }
    }

    func openReels() {
        reelsRevealCompleted = false
        reelsRevealClosing = false
        reelsRevealMasked = true
        reelsRevealProgress = 0
        let duration = ReelsRevealMotion.duration(opening: true, reduceMotion: reduceMotionEnabled)
        ReelsRevealMotion.animate(opening: true, reduceMotion: reduceMotionEnabled,
                                  fromCard: reelsPresenter.origin != .button) {
            reelsRevealProgress = 1
        }
        // Wait for the reveal to FINISH before the first reel plays. Starting
        // earlier played UNDER the (poster-freezing) `.mask()`: those frames were
        // invisible, then dropping the mask snapped the surface to an already-
        // advanced frame — the launch flash. Now, at the animation's end, drop the
        // mask FIRST (the poster / frame 0 shows), THEN start playback from frame 0
        // over the poster that stays underneath (`ReelVideoView` keeps `ReelPoster`
        // behind the surface) → seamless, no flash and no black gap.
        Task {
            guard await cancellableSleep(for: .seconds(duration)) else { return }
            guard reelsPresenter.launch != nil, !reelsRevealClosing else { return }
            reelsRevealMasked = false
            reelsRevealCompleted = true
        }
    }

    var reelsCoverScreen: Bool {
        ReelsCover.isCovered(hasLaunch: reelsPresenter.launch != nil, revealCompleted: reelsRevealCompleted)
    }

    /// La liste se fige sous les réels, sous toute route poussée par-dessus elle (#24171) et sous la
    /// feuille d'un post (#24213).
    var conversationListIsCovered: Bool {
        ConversationListCover.isCovered(reelsCoverScreen: reelsCoverScreen, routeIsEmpty: router.path.isEmpty,
                                        postSheetIsPresented: router.presentedPost != nil)
    }

    /// Closes the reels overlay with the reverse wave: pause the reel, re-apply
    /// the mask, shrink the disc back toward the feed button (1→0), THEN dismiss.
    /// Né d'une carte, le lecteur se referme sur celle du réel qu'on regarde.
    /// Reduce Motion cross-fades.
    func closeReels() {
        guard !reelsRevealClosing else { return }
        reelsRevealClosing = true
        reelsRevealCompleted = false
        reelsRevealMasked = true
        SharedAVPlayerManager.shared.pause()
        // Couper aussi tout réel-AUDIO en cours : il est piloté par le moteur
        // externe `@StateObject` de la page (pas par `SharedAVPlayerManager`), et
        // ni `AudioPlayerView.onDisappear` (early-return pour moteur externe) ni
        // `ReelPageView.onChange(isActive)` (la page reste active à la fermeture)
        // ne le stoppent. `stopAllAudio()` coupe les players audio/externes en
        // laissant le moteur vidéo (repris par la surface de fond du feed).
        PlaybackCoordinator.shared.stopAllAudio()
        let duration = ReelsRevealMotion.duration(opening: false, reduceMotion: reduceMotionEnabled)
        reelsPresenter.aimClosing()
        ReelsRevealMotion.animate(opening: false, reduceMotion: reduceMotionEnabled,
                                  fromCard: reelsPresenter.origin != .button) {
            reelsRevealProgress = 0
        }
        Task {
            guard await cancellableSleep(for: .seconds(duration)) else { return }
            reelsPresenter.dismiss()
            reelsRevealClosing = false
        }
    }
}
