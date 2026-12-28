import SwiftUI
import MeeshySDK
import MeeshyUI

extension StoryViewerView {

    // MARK: - Comments Overlay (Instagram-style)

    /// Builds the floating comments overlay (`StoryCommentsOverlayView`).
    /// Rendered by `StoryViewerContentView` as a sibling of the story card,
    /// NOT inside it, so the overlay does not inherit the card's drag offset,
    /// scale, or 3D rotation.
    ///
    /// The overlay carries no composer of its own: its rows' « Répondre » set the session's
    /// reply target, and the main composer — always at the bottom (`StoryComposerBarView`) —
    /// shows the reply banner above its input row. One comment input zone. The thread,
    /// its count and its loads are `StoryCommentSession`'s.
    func storyCommentsOverlay(zone: StoryCommentsZone.Frame) -> StoryCommentsOverlayView {
        let thread = commentSession.thread
        return StoryCommentsOverlayView(
            storyComments: thread.roots,
            storyCommentCount: commentSession.count,
            storyCommentRepliesMap: thread.replies,
            storyCommentExpandedThreads: thread.expandedThreads,
            storyCommentLoadingReplies: thread.loadingReplies,
            storyCommentRepliesHasMore: thread.repliesHasMore,
            isLoadingComments: commentSession.isLoadingRoots,
            nextPage: thread.nextRootsPage,
            loadNextPage: { await commentSession.loadMoreRoots() },
            isStoryExpired: currentStory?.isExpired() ?? false,
            storyId: currentStory?.id,
            targetCommentId: targetCommentId,
            targetParentCommentId: targetParentCommentId,
            huntTargetComment: { await commentSession.huntTarget([targetCommentId, targetParentCommentId]) },
            loadMoreStoryCommentReplies: { await commentSession.loadMoreReplies(commentId: $0) },
            revealTargetReply: { await commentSession.revealReply(parentId: $0, replyId: $1) },
            showCommentsOverlay: $showCommentsOverlay,
            replyingToStoryComment: $commentSession.replyTarget,
            zone: zone,
            makeStoryCommentRow: makeStoryCommentRow,
            toggleStoryCommentThread: { await commentSession.toggleThread($0) }
        )
    }
}
