package me.meeshy.sdk.model.localtime

import java.time.Instant
import java.time.ZoneId

/**
 * Les fonctions PURES du fuseau (#18739) — miroir de `packages/shared/utils/local-time.ts` : sa forme canonique, son
 * décalage à un instant, et la seule question que l'interface pose : « son heure diffère-t-elle de la mienne
 * MAINTENANT ? ». Un fuseau illisible ne diffère jamais : il n'y a rien à afficher.
 */
public object LocalTimeZones {
    private val ianaShape = Regex("^(?:UTC|[A-Za-z][A-Za-z_-]*(?:/[A-Za-z0-9_+-]+){1,2})$")
    private const val MAX_LENGTH = 64
    private const val SECONDS_PER_MINUTE = 60

    /** Le fuseau sous sa forme canonique (`Europe/Paris`), ou `null` s'il n'est pas un identifiant IANA reconnu. */
    public fun canonical(value: String): String? {
        if (value.isEmpty() || value.length > MAX_LENGTH || !ianaShape.matches(value)) return null
        val resolved = zone(value)?.id ?: return null
        return resolved.takeIf(ianaShape::matches)
    }

    /** Le décalage du fuseau sur UTC à cet instant, en minutes (Paris l'été : 120) ; `null` s'il est illisible. */
    public fun offsetMinutes(timeZone: String, atMillis: Long): Int? {
        val zone = canonical(timeZone)?.let(::zone) ?: return null
        return zone.rules.getOffset(Instant.ofEpochMilli(atMillis)).totalSeconds / SECONDS_PER_MINUTE
    }

    /** L'heure de l'autre s'affiche-t-elle ? Seulement quand les deux décalages sont lisibles et différents à [atMillis]. */
    public fun differ(mine: String, theirs: String, atMillis: Long): Boolean {
        val a = offsetMinutes(mine, atMillis) ?: return false
        val b = offsetMinutes(theirs, atMillis) ?: return false
        return a != b
    }

    internal fun zone(value: String): ZoneId? = runCatching { ZoneId.of(value) }.getOrNull()
}
