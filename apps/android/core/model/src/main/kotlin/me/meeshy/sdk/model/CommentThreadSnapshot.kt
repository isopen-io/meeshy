package me.meeshy.sdk.model

/**
 * Le fil à un instant : ses racines et leurs réponses. Une page de commentaires part à cet instant et revient plus tard ;
 * ce qui a bougé entre-temps (réponse reçue ou écrite, racine retirée) est plus récent qu'elle.
 */
data class CommentThreadSnapshot(val thread: CommentThreadState, val replies: CommentRepliesState) {

    /** Les racines de [page] qui n'ont pas bougé depuis [departure], l'instant où la lecture est partie. */
    fun unmovedSince(departure: CommentThreadSnapshot, page: List<ApiPostComment>): List<ApiPostComment> {
        val before = departure.repliesByRoot()
        val now = repliesByRoot()
        return page.filter { before[it.id] == now[it.id] }
    }

    private fun repliesByRoot(): Map<String, Pair<Int, List<ApiPostComment>>> =
        thread.comments.associate { it.id to ((it.replyCount ?: 0) to replies.repliesFor(it.id)) }
}
