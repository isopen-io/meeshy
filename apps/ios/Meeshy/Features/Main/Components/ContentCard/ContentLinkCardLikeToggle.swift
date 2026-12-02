import Foundation
import MeeshySDK

/// **Le j'aime et le favori de la carte, tels que le lecteur les voit** (#21165,
/// planche `docs/product/planche-carte-publication-en-conversation.html` § 7.4) :
/// mon état et les deux chiffres, en UN couple — jamais un liseré allumé au-dessus
/// d'un chiffre inchangé. La bascule suit la loi du fil (`PostLikeMutation`) : une
/// unité dans le sens du geste, jamais sous zéro.
nonisolated struct ContentLinkCardEngagement: Equatable, Sendable {
    let isLiked: Bool
    let likes: Int
    let isBookmarked: Bool
    let bookmarks: Int

    init(isLiked: Bool, likes: Int, isBookmarked: Bool, bookmarks: Int) {
        self.isLiked = isLiked
        self.likes = likes
        self.isBookmarked = isBookmarked
        self.bookmarks = bookmarks
    }

    init(card: ContentCard) {
        self.init(isLiked: card.isLikedByMe, likes: card.stats.likes,
                  isBookmarked: card.isBookmarkedByMe, bookmarks: card.stats.bookmarks)
    }

    func togglingLike() -> Self {
        let outcome = PostLikeMutation.toggled(isLiked: isLiked, likes: likes)
        return Self(isLiked: outcome.isLiked, likes: outcome.likes, isBookmarked: isBookmarked, bookmarks: bookmarks)
    }

    func togglingBookmark() -> Self {
        let outcome = PostLikeMutation.toggled(isLiked: isBookmarked, likes: bookmarks)
        return Self(isLiked: isLiked, likes: likes, isBookmarked: outcome.isLiked, bookmarks: outcome.likes)
    }

    /// Le j'aime d'avant, le favori d'aujourd'hui : un refus du j'aime ne défait pas un favori posé depuis.
    func restoringLike(from snapshot: Self) -> Self {
        Self(isLiked: snapshot.isLiked, likes: snapshot.likes, isBookmarked: isBookmarked, bookmarks: bookmarks)
    }

    func restoringBookmark(from snapshot: Self) -> Self {
        Self(isLiked: isLiked, likes: likes, isBookmarked: snapshot.isBookmarked, bookmarks: snapshot.bookmarks)
    }
}

/// Ce que la carte demande au réseau : poser l'état VOULU, et rappeler `onRejected`
/// au plus une fois si la file ou le serveur le refuse pour de bon.
@MainActor
protocol ContentLinkCardEngaging: AnyObject {
    func like(postId: String, liked: Bool, likes: Int, onRejected: @escaping @MainActor () -> Void) async
    func bookmark(postId: String, bookmarked: Bool, onRejected: @escaping @MainActor () -> Void) async
}

/// **L'envoi du j'aime et du favori de la carte** — par les MÊMES chemins que le
/// fil et le détail : la file durable (hors ligne, l'état local reste et part au
/// retour du réseau), le reflet dans toutes les copies du post en cache, et
/// l'écrivain unique des favoris (`PostBookmarkWriter`). Un refus revient à l'état
/// d'avant avec un toast discret, jamais une alerte.
@MainActor
final class ContentLinkCardEngagementWriter: ContentLinkCardEngaging {
    nonisolated deinit {}

    typealias BookmarkWrite = @MainActor (_ bookmarked: Bool, _ postId: String, _ onRejected: @escaping @MainActor () -> Void) async -> Void

    private let queue: OfflineQueueing
    private let toasts: FeedbackToastSurfacing
    private let writeBookmark: BookmarkWrite
    private let feedWrites: FeedEngagementWrites

    init(queue: OfflineQueueing = OfflineQueue.shared,
         toasts: FeedbackToastSurfacing? = nil,
         feedCache: any FeedCacheStoring = SharedFeedCache(),
         bookmarks: BookmarkWrite? = nil) {
        self.queue = queue
        self.toasts = toasts ?? FeedbackToastManager.shared
        self.feedWrites = FeedEngagementWrites(feedCache: feedCache)
        self.writeBookmark = bookmarks ?? { bookmarked, postId, onRejected in
            await PostBookmarkWriter(queue: queue).write(bookmarked: bookmarked, postId: postId, post: nil, onRejected: onRejected)
        }
    }

    func like(postId: String, liked: Bool, likes: Int, onRejected: @escaping @MainActor () -> Void) async {
        feedWrites.like(postId: postId, isLiked: liked, likes: likes, persistence: nil)
        let undone = PostLikeMutation.toggled(isLiked: liked, likes: likes)
        let feedWrites = feedWrites
        let rollback: @MainActor () -> Void = {
            feedWrites.like(postId: postId, isLiked: undone.isLiked, likes: undone.likes, persistence: nil)
            onRejected()
        }
        let cmid = ClientMutationId.generate()
        do {
            try await queue.enqueue(.toggleLikePost,
                                    payload: ToggleLikePostPayload(clientMutationId: cmid, postId: postId, liked: liked),
                                    conversationId: nil)
        } catch {
            rollback()
            toasts.showError(ContentLinkCardCopy.likeFailure)
            return
        }
        OutboxOutcomeObserver.observe(queue: queue, cmid: cmid, rollback: rollback, toast: ContentLinkCardCopy.likeFailure)
    }

    func bookmark(postId: String, bookmarked: Bool, onRejected: @escaping @MainActor () -> Void) async {
        await writeBookmark(bookmarked, postId, onRejected)
    }
}
