package me.meeshy.sdk.model

/** Une réaction d'un commentaire, verrouillée pendant que son toucher est en vol (iOS `CommentHeartLedger.Mark`). */
data class StoryCommentReactionMark(val commentId: String, val emoji: String)

/** Une réaction telle que la rangée la dessine : son glyphe, son compte, la mienne, en vol (iOS `CommentReactionTally.Entry`). */
data class CommentReactionEntry(
    val glyph: CommentReactionGlyph,
    val count: Int,
    val isMine: Boolean,
    val isInFlight: Boolean,
) {
    val emoji: String get() = glyph.emoji
}

/** Le compte servi d'un emoji (zéro quand personne ne l'a posé). */
fun StoryComment.reactionCount(emoji: String): Int = reactions[emoji] ?: 0

/** Mon cœur sur ce commentaire. */
val StoryComment.likedByMe: Boolean get() = STORY_COMMENT_HEART in myReactions

/** Les quatre réactions rapides, dans l'ordre de la rangée, puis une réaction retirée encore posée (#25961). */
fun StoryComment.reactionTally(inFlight: Set<StoryCommentReactionMark>): List<CommentReactionEntry> =
    CommentReactionGlyph.entries.map { glyph ->
        CommentReactionEntry(
            glyph = glyph,
            count = reactionCount(glyph.emoji),
            isMine = glyph.emoji in myReactions,
            isInFlight = StoryCommentReactionMark(id, glyph.emoji) in inFlight,
        )
    }.filter { it.glyph.isOffered || it.count > 0 || it.isMine }

/** Bascule [emoji] pour le lecteur : le compte suit d'une unité, et un compte nul quitte le résumé. */
internal fun StoryComment.flippingReaction(emoji: String): StoryComment {
    val nowMine = emoji !in myReactions
    val count = (reactionCount(emoji) + if (nowMine) 1 else -1).coerceAtLeast(0)
    return copy(
        reactions = reactions.withCount(emoji, count),
        myReactions = if (nowMine) myReactions + emoji else myReactions - emoji,
    )
}

/** L'agrégat ABSOLU d'un emoji ; la mienne ne bouge que si c'est moi qui ai réagi. */
internal fun StoryComment.applyingReaction(emoji: String, absoluteCount: Int, mineChange: Boolean?): StoryComment = copy(
    reactions = reactions.withCount(emoji, absoluteCount.coerceAtLeast(0)),
    myReactions = when (mineChange) {
        true -> myReactions + emoji
        false -> myReactions - emoji
        null -> myReactions
    },
)

/**
 * Le résumé servi d'un commentaire. Sans résumé (vieille passerelle, vieille ligne), seul le total est connu, et il se lit
 * en cœurs — ce que la ligne montrait avant que le résumé existe (iOS `FeedComment.reactionCount(of:)`).
 */
internal fun ApiPostComment.servedReactions(): Map<String, Int> =
    reactionSummary?.filterValues { it > 0 }
        ?: (likeCount ?: 0).takeIf { it > 0 }?.let { mapOf(STORY_COMMENT_HEART to it) }
        ?: emptyMap()

private fun Map<String, Int>.withCount(emoji: String, count: Int): Map<String, Int> =
    if (count > 0) this + (emoji to count) else this - emoji
