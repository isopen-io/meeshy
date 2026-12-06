package me.meeshy.sdk.model.callavailability

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import me.meeshy.sdk.model.connection.SyncPillEntry
import me.meeshy.sdk.model.connection.SyncPillReducer
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.syncpill.SyncPillGlyph

/**
 * Ce que « dispo pour un appel » DIT (#18743) — lois pures, aucune ressource : « Dispo pour un appel jusqu'à 18:30 » et
 * « Dispo jusqu'à 18:30 » se composent dans la couche écran, sept langues.
 */
public object CallAvailabilityPresentation {
    private const val MINUTE_MS = 60_000L
    private const val HOUR_MINUTES = 60L
    private const val EVENING_MAX_MINUTES = 720L

    /** La fin, à l'heure locale du LECTEUR : le [pattern] 12 h / 24 h du système quand il est donné, sinon l'heure courte de [locale]. */
    public fun untilClock(untilMillis: Long, zone: ZoneId, locale: Locale, pattern: String? = null): String {
        val formatter = pattern?.let { DateTimeFormatter.ofPattern(it, locale) }
            ?: DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale)
        return formatter.format(Instant.ofEpochMilli(untilMillis).atZone(zone))
    }

    /** Combien de temps [state] reste affichable à [nowMillis] ; `null` s'il ne l'est plus (ou n'existe pas). */
    public fun visibleFor(state: CallAvailabilityState?, nowMillis: Long): Long? =
        state?.takeIf { it.isLive(nowMillis) }?.let { it.untilMillis - nowMillis }

    /**
     * La fin AFFICHÉE le temps de l'accusé (pose optimiste) : la règle de `callAvailabilityEndsAt` — une heure, ou minuit
     * local sans dépasser 12 h. Le serveur fait foi dès qu'il répond.
     */
    public fun provisionalEnd(duration: CallAvailabilityDuration, nowMillis: Long, zone: ZoneId): Long = when (duration) {
        CallAvailabilityDuration.HOUR -> nowMillis + HOUR_MINUTES * MINUTE_MS
        CallAvailabilityDuration.EVENING -> minOf(nextMidnight(nowMillis, zone), nowMillis + EVENING_MAX_MINUTES * MINUTE_MS)
    }

    /** « Ce soir » ne se propose que s'il finit vraiment à minuit local (miroir de `callAvailabilityEveningOffered`, #21597). */
    public fun eveningOffered(nowMillis: Long, zone: ZoneId): Boolean =
        nextMidnight(nowMillis, zone) - nowMillis <= EVENING_MAX_MINUTES * MINUTE_MS

    /** Le premier instant du lendemain local ; `atStartOfDay` prend l'instant du saut quand l'heure d'été saute minuit. */
    private fun nextMidnight(nowMillis: Long, zone: ZoneId): Long =
        Instant.ofEpochMilli(nowMillis).atZone(zone).toLocalDate().plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
}

/**
 * Qui voit quoi, côté CLIENT (la loi reste au serveur, ceci ne fait que choisir quoi PROPOSER) : le statut se montre dès Ami
 * (`presence.callAvailability`, FRIEND), servi par défaut et excluable pour UNE personne. Mon propre statut n'est jamais
 * rangé comme celui d'un autre.
 */
public object CallAvailabilityPersonRules {
    public fun mayShare(level: RelationLevel): Boolean = level >= RelationLevel.FRIEND

    public fun shows(userId: String?, viewerId: String?): Boolean = !userId.isNullOrBlank() && userId != viewerId
}

/** Ce que la section de « Moi » propose, en UN tap : choisir une durée, ou « Plus dispo ». */
public enum class CallAvailabilityGesture {
    CHOOSE,
    END,
    ;

    public companion object {
        public fun of(own: OwnCallAvailability?, nowMillis: Long): CallAvailabilityGesture =
            if (own?.isLive(nowMillis) == true) END else CHOOSE
    }
}

public data class CallAvailabilityPillItem(val id: String, val userId: String, val label: String, val expiresAtMs: Long)

/**
 * Les annonces « Awa est dispo pour un appel » que la SyncPill fait défiler (#18743) : la pastille défile, DISPARAÎT, et ne
 * revient que sur une NOUVELLE pose — jamais persistée, jamais un message de conversation. Rien pour une fin.
 */
public data class CallAvailabilityPillAnnouncements(
    val items: List<CallAvailabilityPillItem> = emptyList(),
    val seen: Set<String> = emptySet(),
) {
    public fun announce(id: String, userId: String, label: String, nowMs: Long): CallAvailabilityPillAnnouncements {
        if (id in seen || label.isBlank()) return this
        return copy(
            items = items.filterNot { it.userId == userId } + CallAvailabilityPillItem(id, userId, label, nowMs + VISIBLE_MS),
            seen = (seen + id).toList().takeLast(SEEN_LIMIT).toSet(),
        )
    }

    public fun expire(nowMs: Long): CallAvailabilityPillAnnouncements {
        val alive = items.filter { it.expiresAtMs > nowMs }
        return if (alive.size == items.size) this else copy(items = alive)
    }

    public fun nextExpiryMs(): Long? = items.minOfOrNull { it.expiresAtMs }

    public fun entries(): List<SyncPillEntry> =
        items.map { SyncPillEntry.forAnnouncement(it.id, it.label, SyncPillGlyph.CALL_AVAILABILITY) }

    public companion object {
        public const val VISIBLE_MS: Long = SyncPillReducer.CLEAR_AFTER_MS

        private const val SEEN_LIMIT = 64

        public fun availableId(userId: String, atMillis: Long): String = "call-availability:$userId:available:$atMillis"
    }
}
