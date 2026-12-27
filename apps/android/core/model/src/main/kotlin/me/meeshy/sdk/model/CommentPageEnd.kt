package me.meeshy.sdk.model

import kotlinx.serialization.Serializable

/**
 * La fin d'une page de commentaires ou de réponses telle que la passerelle la SERT (#26661) : le curseur est opaque et
 * ne se fabrique jamais d'un identifiant de ligne — la passerelle ignore un curseur qu'elle n'a pas émis et ressert la
 * première page. Sans curseur, il n'y a pas de suite, quoi que dise `hasMore`.
 */
data class CommentPageEnd(val nextCursor: String? = null, val hasMore: Boolean = false) {
    val canContinue: Boolean get() = hasMore && !nextCursor.isNullOrBlank()

    companion object {
        /** Rien après cette page. */
        val LAST: CommentPageEnd = CommentPageEnd()
    }
}

/** La fin de page d'une réponse ; sans bloc `pagination`, la page est la dernière. */
fun Pagination?.commentPageEnd(): CommentPageEnd =
    if (this == null) CommentPageEnd.LAST else CommentPageEnd(nextCursor, hasMore)

/**
 * Où reprend la lecture d'un fil GARDÉ sur le disque : le curseur servi, valable tant que [tailId] est la dernière ligne
 * du fil relu. Les deux charges s'écrivent séparément ; un repère qui ne suit pas son fil est ignoré.
 */
@Serializable
data class CommentThreadBookmark(val tailId: String, val nextCursor: String? = null, val hasMore: Boolean = false) {
    fun endOf(rows: List<ApiPostComment>): CommentPageEnd? =
        if (rows.lastOrNull()?.id == tailId) CommentPageEnd(nextCursor, hasMore) else null
}
