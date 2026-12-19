import Foundation
import MeeshySDK

// MARK: - Comment Like (optimistic, socket-reaction driven)

/// Le cœur d'un commentaire (réconciliation par agrégat absolu + bascule
/// optimiste avec rollback), hors de `PostDetailViewModel.swift`.
extension PostDetailViewModel {

    /// Réconciliation par l'agrégat ABSOLU d'un événement cœur de commentaire :
    /// pose `likes = count` sur la ligne (top-level ou réponse) et laisse le
    /// registre décider de « mon cœur » — depuis #20410, à partir de l'ACTEUR et
    /// de la DIRECTION du geste, jamais d'un roster de réacteurs (ni de
    /// `hasCurrentUser`, calculé côté gateway relativement à l'ACTEUR, donc faux
    /// pour les destinataires d'un broadcast). L'affichage `likes + delta`
    /// converge vers la vérité serveur sans jamais compter double.
    func applyCommentReactionAggregate(commentId: String, emoji: String = StoryViewerView.heartEmoji,
                                       count: Int, wireAction: String, actorUserId: String) {
        let resolvedCount = commentHearts.reconcile(commentId: commentId, emoji: emoji, count: count,
                                                    change: CommentHeartLedger.HeartChange(wireAction: wireAction),
                                                    actorUserId: actorUserId, myUserId: AuthManager.shared.currentUser?.id)
        if let idx = comments.firstIndex(where: { $0.id == commentId }) {
            comments[idx].setReactionCount(resolvedCount, of: emoji)
            return
        }
        for (key, var replies) in repliesMap {
            if let idx = replies.firstIndex(where: { $0.id == commentId }) {
                replies[idx].setReactionCount(resolvedCount, of: emoji)
                repliesMap[key] = replies
                return
            }
        }
    }

    /// Like/unlike d'un commentaire — optimistic + réaction socket cœur + rollback.
    /// Miroir exact de `CommentsSheetView.toggleCommentLike` pour que le like de
    /// commentaire dans le détail de post se comporte comme dans la sheet.
    func toggleCommentLike(_ commentId: String, postId: String, emoji: String = StoryViewerView.heartEmoji) async {
        guard let wasLiked = commentHearts.begin(commentId, emoji: emoji) else { return }
        let delivered = await CommentHeartTransport.deliver(wasLiked: wasLiked, commentId: commentId,
                                                            postId: postId, emoji: emoji)
        commentHearts.settle(commentId, emoji: emoji, wasLiked: wasLiked, delivered: delivered)
    }
}
