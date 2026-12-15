package me.meeshy.sdk.model.relation

/**
 * D'OÙ VIENT LE GESTE DE PARTAGER (#24087, miroir de `preselectedSharedLocationPrecision`,
 * `packages/shared/types/shared-location-constants.ts`, et de `SharedLocationShareOrigin.swift`) : la réponse à une
 * demande présélectionne la position exacte, un partage spontané garde la ville. La personne voit le choix et valide
 * elle-même ; rien ne part avant son geste.
 */
public enum class SharedLocationShareOrigin(public val preselectedPrecision: SharedLocationPrecision) {
    SPONTANEOUS(SharedLocationPrecision.CITY),
    REQUEST(SharedLocationPrecision.EXACT),
}

/**
 * CEUX DONT J'AI TOUCHÉ LA DEMANDE DE POSITION (« Tu es où ? », « Redemander », « Demander à prolonger »), le temps de
 * la fenêtre d'une demande : leur fiche ouvre la feuille de partage une fois, sur la position exacte. Mémoire de
 * session, sans persistance. Seul un TOUCHER note : lister une notification ne note rien.
 */
public class PositionRequestInbox {

    private data class Entry(val untilMs: Long, val opened: Boolean)

    private val pending = HashMap<String, Entry>()

    public fun noteTapped(type: String?, senderId: String?, nowMs: Long) {
        val requester = senderId?.trim()?.lowercase()?.takeIf { it.isNotEmpty() } ?: return
        if (type?.lowercase() !in REQUEST_TYPES) return
        synchronized(pending) { pending[requester] = Entry(untilMs = nowMs + WINDOW_MS, opened = false) }
    }

    public fun originFor(userId: String, nowMs: Long): SharedLocationShareOrigin =
        if (live(userId, nowMs) == null) SharedLocationShareOrigin.SPONTANEOUS else SharedLocationShareOrigin.REQUEST

    /** La feuille s'ouvre-t-elle d'elle-même ? Une fois par demande. */
    public fun takeOpening(userId: String, nowMs: Long): Boolean = synchronized(pending) {
        val entry = live(userId, nowMs)?.takeUnless { it.opened } ?: return@synchronized false
        pending[userId.lowercase()] = entry.copy(opened = true)
        true
    }

    private fun live(userId: String, nowMs: Long): Entry? =
        synchronized(pending) { pending[userId.lowercase()]?.takeIf { it.untilMs > nowMs } }

    public companion object {
        /** `SHARED_LOCATION_REQUEST_NOTIFICATION_TYPES` de `packages/shared/types/shared-location-constants.ts`. */
        public val REQUEST_TYPES: Set<String> = setOf("location_ask", "location_share_requested")

        /** `SHARED_LOCATION_REQUEST_WINDOW_MINUTES` : 30 minutes. */
        public const val WINDOW_MS: Long = 30L * 60L * 1000L

        public val shared: PositionRequestInbox = PositionRequestInbox()
    }
}
