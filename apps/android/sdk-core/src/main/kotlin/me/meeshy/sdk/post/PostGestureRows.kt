package me.meeshy.sdk.post

import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.outbox.OutboxMutation
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.session.AccountClosedException

/**
 * Pose la trace du geste sous le `cmid` de SA ligne, puis la met en file. Une mutation que la file annule par son
 * contraire ne crée aucune ligne : sa trace sort avec elle, et celles des lignes que la file vient de retirer (annulées
 * ou remplacées) aussi — une trace orpheline ferait croire à un geste plus récent qui ne partira jamais.
 */
internal suspend fun OutboxRepository.enqueueTraced(
    traces: GestureTraces,
    postId: String,
    mutation: OutboxMutation,
    revertTo: Boolean,
    state: Boolean,
    count: Int,
) {
    traces.record(mutation.cmid, postId, revertTo, state, count)
    if (enqueue(mutation) == null) traces.discard(mutation.cmid)
    traces.cmidsOf(postId).filter { it != mutation.cmid && stateOf(it) == null }.forEach(traces::discard)
}

/** Une mutation sans bascule de la ligne : elle hérite de la trace de la ligne que la file vient de remplacer. */
internal suspend fun OutboxRepository.enqueueAdopting(traces: GestureTraces, postId: String, mutation: OutboxMutation, state: Boolean) {
    val cmid = enqueue(mutation)
    traces.adopt(cmid, state, traces.cmidsOf(postId).filter { it != cmid && stateOf(it) == null })
}

/** La ligne [row] avec le cœur dans l'état [liked] et son compte, ou `null` quand elle y est déjà. */
internal fun likeRow(row: ApiPost, liked: Boolean): ApiPost? =
    if ((row.isLikedByMe == true) == liked) null
    else row.copy(isLikedByMe = liked, likeCount = adjustedCount(row.likeCount, wasSet = !liked))

/** Le pendant de [likeRow] pour le favori. */
internal fun bookmarkRow(row: ApiPost, bookmarked: Boolean): ApiPost? =
    if ((row.isBookmarkedByMe == true) == bookmarked) null
    else row.copy(isBookmarkedByMe = bookmarked, bookmarkCount = adjustedCount(row.bookmarkCount, wasSet = !bookmarked))

/** Le j'aime de la ligne [written] reporté sur [served], une ligne lue du serveur ; `null` quand elle le dit déjà. */
internal fun carriedLike(served: ApiPost, written: ApiPost): ApiPost? = likeRow(served, liked = written.isLikedByMe == true)

/** Le pendant de [carriedLike] pour le favori. */
internal fun carriedBookmark(served: ApiPost, written: ApiPost): ApiPost? =
    bookmarkRow(served, bookmarked = written.isBookmarkedByMe == true)

internal fun adjustedCount(current: Int?, wasSet: Boolean): Int =
    ((current ?: 0) + if (wasSet) -1 else 1).coerceAtLeast(0)

/** Ce qu'une réécriture de ligne a trouvé : la ligne AVANT réécriture, `null` si absente ou réécriture sans effet. */
internal class RowRewrite(val before: ApiPost?)

/**
 * Un geste d'un compte fermé depuis est REFUSÉ par une exception, comme [OutboxRepository.enqueue] le fait : un
 * `false` se confondrait avec « post absent du fil », que l'hôte (Reels) rabat sur un appel réseau non clôturé.
 */
internal fun RowRewrite?.orClosed(): ApiPost? = (this ?: throw AccountClosedException()).before
