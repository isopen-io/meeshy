import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le chargement des commentaires de la feuille du fil, hors du god object.**
///
/// Le fil racine et les fils de réponses passent par le view model partagé
/// (`CommentThreadViewModel`, #13133) ; la feuille ne fait qu'y semer ses cœurs.
extension CommentsSheetView {

    /// The cached replies first, so the previews show at once; then the roots,
    /// which carry their own previews; then only the threads still unknown —
    /// asking for them first would read what the page of roots brings (#26655).
    func openThread() async {
        let thread = seedingThread()
        await thread.restoreCachedReplies()
        await loadFullCommentsIfNeeded()
        await thread.preloadReplyPreviews()
    }

    /// The feed embeds only the top 3 comments of a post (gateway
    /// `postIncludes.ts` `take: 3`): when the server-known total says more
    /// exist, the full first page loads cache-first through the shared thread
    /// (merged over an optimistic send or a socket echo that landed first).
    func loadFullCommentsIfNeeded() async {
        guard post.commentCount > post.comments.count else { return }
        await seedingThread().loadRoots(serverTotal: post.commentCount)
    }

    // MARK: - The rest of the thread

    /// The next page at the served cursor, then the replies of its rows when the server embedded none (#26661).
    func loadMoreComments() async {
        let thread = seedingThread()
        guard await thread.loadMoreRoots() == .network else { return }
        await thread.preloadReplyPreviews(onlyUnread: true)
    }

    // MARK: - Thread Management

    func toggleThread(_ commentId: String) async {
        await seedingThread().toggleThread(commentId)
    }

    private func loadReplies(commentId: String) async {
        await seedingThread().loadReplies(commentId: commentId)
    }

    func loadMoreReplies(commentId: String) async {
        await seedingThread().loadMoreReplies(commentId: commentId)
    }

    /// Chasse paginée bornée d'une RÉPONSE notifiée hors de la première page
    /// de son fil.
    func loadRepliesUntilPresent(_ replyId: String, in commentId: String) async -> Bool {
        await seedingThread().loadRepliesUntilPresent(replyId, in: commentId)
    }

    /// Le fil, avec le semis des cœurs des lignes qui arrivent.
    func seedingThread() -> CommentThreadViewModel {
        thread.onRepliesLoaded = likedIdsSeeder
        thread.onRootsLoaded = likedIdsSeeder
        return thread
    }
}
