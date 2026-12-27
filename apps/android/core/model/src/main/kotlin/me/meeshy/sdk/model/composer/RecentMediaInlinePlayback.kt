package me.meeshy.sdk.model.composer

/**
 * **Une seule vidéo jouée à la fois** (#25161, iOS `RecentMediaInlinePlayback`) : en lancer une arrête la précédente, retoucher
 * celle qui joue la met en pause ou la reprend, quitter l'image par rangée ou la tuile l'arrête.
 */
data class RecentMediaInlinePlayback(val current: String? = null, val isPaused: Boolean = false) {
    fun isPlaying(id: String): Boolean = current == id && !isPaused

    fun toggled(id: String): RecentMediaInlinePlayback =
        if (current == id) copy(isPaused = !isPaused) else RecentMediaInlinePlayback(current = id)

    fun left(id: String): RecentMediaInlinePlayback = if (current == id) RecentMediaInlinePlayback() else this

    fun atColumns(columns: Int): RecentMediaInlinePlayback = if (columns == 1) this else RecentMediaInlinePlayback()

    companion object {
        const val SKIP_MS: Long = 10_000

        /** Le temps où mène un saut, borné à la vidéo ; une durée inconnue (`0`) ne borne que le début. */
        fun seek(fromMs: Long, byMs: Long, durationMs: Long): Long {
            val ahead = (fromMs + byMs).coerceAtLeast(0)
            return if (durationMs > 0) ahead.coerceAtMost(durationMs) else ahead
        }
    }
}
