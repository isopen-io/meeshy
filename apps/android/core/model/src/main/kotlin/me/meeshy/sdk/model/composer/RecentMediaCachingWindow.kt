package me.meeshy.sdk.model.composer

/**
 * Thumbnail prefetch window around the last cell that appeared — port of iOS
 * `RecentMediaCachingWindow`: what is about to scroll in is prepared, what left is released.
 */
object RecentMediaCachingWindow {
    data class Delta(val start: List<String>, val stop: List<String>)

    const val ROWS_BEFORE = 2
    const val ROWS_AFTER = 4

    fun ids(around: String, ids: List<String>, columns: Int): List<String> {
        return around(ids.indexOf(around), ids, columns)
    }

    /** La même fenêtre par le rang : une pellicule de 30 000 médias n'est lue qu'autour de lui. */
    fun <T> around(rank: Int, media: List<T>, columns: Int): List<T> {
        if (rank !in media.indices) return emptyList()
        val lower = (rank - ROWS_BEFORE * columns).coerceAtLeast(0)
        val upper = (rank + (ROWS_AFTER + 1) * columns).coerceAtMost(media.size)
        return media.subList(lower, upper).toList()
    }

    fun delta(from: List<String>, to: List<String>): Delta {
        val before = from.toSet()
        val after = to.toSet()
        return Delta(start = to.filter { it !in before }, stop = from.filter { it !in after })
    }
}
