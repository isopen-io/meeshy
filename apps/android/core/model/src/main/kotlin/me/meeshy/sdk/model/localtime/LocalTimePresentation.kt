package me.meeshy.sdk.model.localtime

import java.time.Instant
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlin.math.abs
import me.meeshy.sdk.model.connection.SyncPillEntry
import me.meeshy.sdk.model.connection.SyncPillReducer
import me.meeshy.sdk.model.syncpill.SyncPillGlyph

/**
 * Ce que l'heure locale d'un Ami DIT (#18739) — lois pures, aucune ressource : les libellés se résolvent dans la couche
 * écran, sept langues. Elle ne se montre que quand son décalage diffère du mien À L'INSTANT ([LocalTimeZones.differ]).
 */
public object LocalTimePresentation {
    private const val MINUTE_MS = 60_000L
    private const val MINUTES_PER_HOUR = 60

    /** Le fuseau à montrer : le sien quand il diffère du mien maintenant, sinon `null` (même heure, ou l'un illisible). */
    public fun shownTimeZone(mine: String?, theirs: String?, nowMs: Long): String? =
        theirs?.takeIf { mine != null && LocalTimeZones.differ(mine, it, nowMs) }

    /**
     * L'heure qu'il est dans [timeZone], à la minute : le [pattern] de l'appareil quand il est donné (12 h / 24 h du
     * réglage système), sinon l'heure courte de [locale]. `null` si le fuseau est illisible.
     */
    public fun clockText(timeZone: String, nowMs: Long, locale: Locale, pattern: String? = null): String? {
        val zone = LocalTimeZones.canonical(timeZone)?.let(LocalTimeZones::zone) ?: return null
        val formatter = pattern?.let { DateTimeFormatter.ofPattern(it, locale) }
            ?: DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale)
        return formatter.format(Instant.ofEpochMilli(nowMs).atZone(zone))
    }

    /** « UTC », « UTC+9 », « UTC+5:30 », « UTC-3 ». */
    public fun offsetLabel(minutes: Int): String {
        if (minutes == 0) return "UTC"
        val sign = if (minutes > 0) "+" else "-"
        val hours = abs(minutes) / MINUTES_PER_HOUR
        val rest = abs(minutes) % MINUTES_PER_HOUR
        val tail = if (rest == 0) "" else ":${rest.toString().padStart(2, '0')}"
        return "UTC$sign$hours$tail"
    }

    public fun offsetLabelAt(timeZone: String, nowMs: Long): String? =
        LocalTimeZones.offsetMinutes(timeZone, nowMs)?.let(::offsetLabel)

    /** L'isolement Unicode d'un fragment de gauche à droite (`UTC+9`) dans une phrase arabe : ses signes ne se retournent pas. */
    public fun ltrIsolated(text: String): String = "⁦$text⁩"

    /** La ville d'une annonce : le dernier segment de l'identifiant IANA (`America/New_York` → « New York »). */
    public fun city(timeZone: String): String = timeZone.substringAfterLast('/').replace('_', ' ')

    /** Combien attendre pour que l'heure affichée change : la prochaine minute pleine. */
    public fun millisToNextMinute(nowMs: Long): Long = MINUTE_MS - Math.floorMod(nowMs, MINUTE_MS)
}

/** Mon propre fuseau ne m'est jamais montré, ni celui d'une identité absente. */
public object LocalTimeRules {
    public fun shows(userId: String?, viewerId: String?): Boolean = !userId.isNullOrBlank() && userId != viewerId
}

/** Une annonce prête pour la SyncPill : qui, le libellé composé, et quand elle s'efface. */
public data class LocalTimePillItem(val id: String, val userId: String, val label: String, val expiresAtMs: Long)

/**
 * Les annonces « Awa est maintenant à l'heure de Tokyo » que la SyncPill fait défiler (#18739), règle du porteur : la
 * pastille défile, DISPARAÎT, et ne revient que sur un NOUVEL événement — elle ne persiste jamais. Une annonce déjà vue
 * (même id) n'est jamais rejouée, et UNE pastille par personne : un second voyage remplace le premier.
 */
public data class LocalTimePillAnnouncements(
    val items: List<LocalTimePillItem> = emptyList(),
    val seen: Set<String> = emptySet(),
) {
    public fun announce(id: String, userId: String, label: String, nowMs: Long): LocalTimePillAnnouncements {
        if (id in seen || label.isBlank()) return this
        val item = LocalTimePillItem(id, userId, label, nowMs + VISIBLE_MS)
        return copy(
            items = items.filterNot { it.userId == userId } + item,
            seen = (seen + id).toList().takeLast(SEEN_LIMIT).toSet(),
        )
    }

    public fun expire(nowMs: Long): LocalTimePillAnnouncements {
        val alive = items.filter { it.expiresAtMs > nowMs }
        return if (alive.size == items.size) this else copy(items = alive)
    }

    public fun nextExpiryMs(): Long? = items.minOfOrNull { it.expiresAtMs }

    public fun entries(): List<SyncPillEntry> =
        items.map { SyncPillEntry.forAnnouncement(it.id, it.label, SyncPillGlyph.LOCAL_TIME) }

    public companion object {
        public const val VISIBLE_MS: Long = SyncPillReducer.CLEAR_AFTER_MS

        private const val SEEN_LIMIT = 64

        public fun idOf(userId: String, timeZone: String, announcement: LocalTimeAnnouncement): String =
            "local-time:$userId:$timeZone:${announcement.kind.wire}:${announcement.atMillis}"
    }
}
