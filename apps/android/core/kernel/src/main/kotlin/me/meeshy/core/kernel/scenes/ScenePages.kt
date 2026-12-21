package me.meeshy.core.kernel.scenes

import java.time.Instant
import java.time.format.DateTimeParseException

/**
 * Les pages de mes scènes (miroir de `ScenePages` d'iOS, #23119, #23181) : une première page relue ne fait pas
 * oublier les pages plus anciennes déjà lues, sauf si elle se dit complète — alors elle fait foi.
 */
public object ScenePages {
    /** Le plafond de ce qui se garde : une quinzaine de pages. */
    public const val KEPT_LIMIT: Int = 600

    public fun merge(fresh: List<SceneMedia>, hasMore: Boolean, cached: List<SceneMedia>): List<SceneMedia> {
        if (!hasMore) return fresh
        val oldest = fresh.mapNotNull { instant(it.origin.createdAt) }.minOrNull() ?: return fresh
        val known = fresh.mapTo(HashSet()) { it.id }
        val older = cached.filter { it.id !in known && instant(it.origin.createdAt)?.let { at -> at <= oldest } == true }
        return (fresh + older).take(KEPT_LIMIT)
    }

    /**
     * Le curseur de la page suivante — `null` quand la page est vide ou rend le curseur demandé : une sentinelle
     * réapparue relirait sinon la même page sans fin.
     */
    public fun followingCursor(requested: String?, served: String?, pageCount: Int): String? =
        served?.takeIf { pageCount > 0 && it != requested }

    public fun appending(page: List<SceneMedia>, to: List<SceneMedia>): List<SceneMedia> {
        val known = to.mapTo(HashSet()) { it.id }
        return (to + page.filter { it.id !in known }).take(KEPT_LIMIT)
    }

    private fun instant(iso: String): Instant? = try {
        Instant.parse(iso)
    } catch (_: DateTimeParseException) {
        null
    }
}

/**
 * Une relecture récente ne repart pas (miroir de `SourcesFreshness`, #23181) : la passerelle ne se relit que si la
 * dernière lecture réussie a plus de trois minutes. Sans lecture, ou sur une horloge qui recule, rien n'est frais.
 */
public object SceneFreshness {
    public const val WINDOW_MS: Long = 180_000L

    public fun isFresh(refreshedAt: Long?, now: Long, windowMs: Long = WINDOW_MS): Boolean {
        val age = now - (refreshedAt ?: return false)
        return age in 0L until windowMs
    }
}
