package me.meeshy.sdk.model

/**
 * **Les gestes d'un post encore dus au serveur** (file d'envoi durable) et ce qu'ils font à une relecture qui ne les
 * connaît pas encore (#22630). Une story ou un réel ouvert juste après un j'aime posé hors ligne se relit par son id ;
 * sans cette couche, la réponse éteindrait le cœur que le lecteur vient d'allumer. `null` : rien n'attend.
 */
public data class PendingPostGestures(
    val liked: Boolean? = null,
    val bookmarked: Boolean? = null,
) {
    public fun overlaid(post: ApiPost): ApiPost = post.withLike(liked).withBookmark(bookmarked)

    /**
     * Les réactions de story encore en file (`REACT_STORY`, posées par le lecteur hors ligne) : la ❤️ y est un j'aime
     * dû (#22635), la même route `POST /posts/:id/like`. Un j'aime ou un retrait explicites en file gardent la main.
     */
    public fun withQueuedStoryReactions(emojis: Collection<String>): PendingPostGestures =
        if (liked != null || LIKE_EMOJI !in emojis) this else copy(liked = true)

    public companion object {
        public val None: PendingPostGestures = PendingPostGestures()

        /** Le j'aime d'un post est la réaction ❤️ (passerelle `likePost`). */
        public const val LIKE_EMOJI: String = "❤️"

        private fun ApiPost.withLike(wanted: Boolean?): ApiPost {
            wanted ?: return this
            val mine = currentUserReactions.orEmpty()
            if ((isLikedByMe ?: mine.isNotEmpty()) == wanted) return this
            if (wanted) {
                return copy(
                    isLikedByMe = true,
                    likeCount = (likeCount ?: 0) + 1,
                    currentUserReactions = mine + LIKE_EMOJI,
                    reactionSummary = reactionSummary.orEmpty().stepped(LIKE_EMOJI, 1),
                )
            }
            val withdrawn = mine.lastOrNull { it == LIKE_EMOJI } ?: mine.lastOrNull()
            return copy(
                isLikedByMe = false,
                likeCount = ((likeCount ?: 0) - 1).coerceAtLeast(0),
                currentUserReactions = withdrawn?.let { mine - it } ?: mine,
                reactionSummary = withdrawn?.let { reactionSummary.orEmpty().stepped(it, -1) } ?: reactionSummary,
            )
        }

        private fun ApiPost.withBookmark(wanted: Boolean?): ApiPost {
            wanted ?: return this
            if ((isBookmarkedByMe == true) == wanted) return this
            return copy(
                isBookmarkedByMe = wanted,
                bookmarkCount = ((bookmarkCount ?: 0) + if (wanted) 1 else -1).coerceAtLeast(0),
            )
        }

        private fun Map<String, Int>.stepped(emoji: String, step: Int): Map<String, Int> =
            (this + (emoji to (this[emoji] ?: 0) + step)).filterValues { it > 0 }
    }
}
