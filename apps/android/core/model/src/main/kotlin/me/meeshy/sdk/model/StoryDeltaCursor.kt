package me.meeshy.sdk.model

/**
 * Curseur de la revalidation par delta du plateau (iOS `StoryViewModel.deltaSince`) : `max(updatedAt)` des stories
 * tenues. `null` (plateau vide, cache antérieur au champ) ⇒ liste complète. Dérivé du plateau APRÈS purge : le
 * dériver d'une story retirée avancerait le curseur au-delà de l'état réel et le delta suivant sauterait les
 * tombstones de cet intervalle.
 */
public object StoryDeltaCursor {
    /** Au-delà, le plateau se relit en ENTIER : une différence ne dit ni une story sortie de mon audience, ni une vue faite ailleurs. */
    public const val WHOLE_READ_INTERVAL_MILLIS: Long = 5 * 60_000L

    /** Plus court quand une de MES stories est en ligne : une vue s'y compte sans dater la story. */
    public const val OWN_COUNTS_INTERVAL_MILLIS: Long = 60_000L

    public fun of(posts: List<ApiPost>): String? =
        posts.mapNotNull { post -> post.updatedAt?.let { it to isoToEpochMillisOrNull(it) } }
            .filter { it.second != null }
            .maxByOrNull { it.second ?: Long.MIN_VALUE }
            ?.first

    /**
     * D'où repart la prochaine relecture ; `null`, elle est entière. Même règle que le web (`stories-delta.ts`) et iOS
     * (`StoryTrayReads.deltaCursor`), [wholeReadAt] étant la date de la dernière lecture ENTIÈRE (#26655).
     */
    public fun forReread(held: List<ApiPost>, readerId: String?, wholeReadAt: Long?, nowMillis: Long): String? {
        val mineIsOnline = readerId != null && held.any {
            it.author?.id == readerId && !StoryTrayPurge.isDead(it, currentUserId = null, deletedIds = emptySet(), nowMillis = nowMillis)
        }
        val interval = if (mineIsOnline) OWN_COUNTS_INTERVAL_MILLIS else WHOLE_READ_INTERVAL_MILLIS
        val isRecent = wholeReadAt != null && nowMillis - wholeReadAt in 0 until interval
        return if (isRecent) of(held) else null
    }
}
