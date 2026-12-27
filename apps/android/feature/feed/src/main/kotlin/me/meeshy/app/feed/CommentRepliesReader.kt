package me.meeshy.app.feed

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.CommentLikeState
import me.meeshy.sdk.model.CommentRepliesState
import me.meeshy.sdk.model.commentPageEnd
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.post.PostRepository

/**
 * Les LECTURES des réponses d'un fil de commentaires : l'aperçu venu avec la page (#26655), la lecture du fil quand on le
 * déplie, et « Voir plus de réponses » au curseur servi (#26661). [CommentRepliesState] dit ce que l'état devient ; ici,
 * quand une requête part. Une lecture par fil à la fois, jamais deux fois la même page.
 */
internal class CommentRepliesReader(
    private val postId: String,
    private val posts: PostRepository,
    private val scope: CoroutineScope,
    private val replies: MutableStateFlow<CommentRepliesState>,
    private val likes: MutableStateFlow<CommentLikeState>,
) {
    /**
     * Pose les premières réponses que la page [comments] porte elle-même : les fils se goûtent sans une requête de plus.
     * [resumable] faux quand les lignes viennent du disque.
     */
    fun seed(comments: List<ApiPostComment>, resumable: Boolean) {
        replies.update { it.previewed(comments, resumable) }
        likes.update { held -> held.seeded(comments.flatMap { it.repliesPreview?.items.orEmpty() }, HEART) }
    }

    /**
     * Contre une passerelle qui ne joint pas les réponses : une lecture par fil, bornée aux [PREVIEW_PRELOAD_LIMIT]
     * premières racines de [thread] qui en ont. Un fil lu, en aperçu ou en vol n'est jamais redemandé.
     */
    fun preloadMissing(thread: List<ApiPostComment>) {
        val roots = thread.filter { it.parentId.isNullOrBlank() && (it.replyCount ?: 0) > 0 }.map { it.id }
        val targets = replies.value.previewTargets(roots, PREVIEW_PRELOAD_LIMIT)
        if (targets.isEmpty()) return
        replies.update { it.beginLoadAll(targets) }
        targets.forEach { read(it, cursor = null) }
    }

    /** Déplie ou replie le fil sous [commentId]. */
    fun toggle(commentId: String) {
        if (replies.value.isExpanded(commentId)) {
            replies.update { it.collapsed(commentId) }
            return
        }
        open(commentId)
    }

    /** Déplie le fil sous [parentId] et lit ce qui lui manque : rien s'il est déjà lu, la suite de l'aperçu sinon. */
    fun open(parentId: String) {
        if (replies.value.isExpanded(parentId)) return
        replies.update { it.expanded(parentId) }
        val began = replies.value.beginLoad(parentId) ?: return
        replies.value = began
        read(parentId, began.nextCursor(parentId))
    }

    /** « Voir plus de réponses » : la page suivante, au curseur servi. */
    fun more(parentId: String) {
        val began = replies.value.beginLoadMore(parentId) ?: return
        replies.value = began
        read(parentId, began.nextCursor(parentId))
    }

    private fun read(parentId: String, cursor: String?) {
        scope.launch {
            try {
                when (val result = posts.replyPage(postId, parentId, cursor, PAGE_SIZE)) {
                    is NetworkResult.Success -> {
                        val page = result.data
                        replies.update { it.loaded(parentId, page.data, page.pagination.commentPageEnd(), continues = cursor != null) }
                        likes.update { it.seeded(page.data, HEART) }
                    }
                    is NetworkResult.Failure -> replies.update { it.failed(parentId) }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                replies.update { it.failed(parentId) }
            }
        }
    }

    private companion object {
        const val PAGE_SIZE = 20
        const val HEART = "❤️"

        /** Les racines dont les réponses se préchargent une à une (iso iOS `prefix(5)`). */
        const val PREVIEW_PRELOAD_LIMIT = 5
    }
}
