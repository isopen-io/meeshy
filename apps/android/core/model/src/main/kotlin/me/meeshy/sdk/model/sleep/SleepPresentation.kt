package me.meeshy.sdk.model.sleep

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
 * Ce que le sommeil d'un Proche DIT (#18740) — lois pures, aucune ressource : « Dort depuis 23:40 » et « Réveillé·e
 * depuis 7:05 » se composent dans la couche écran, sept langues.
 */
public object SleepPresentation {
    /** Le début, à l'heure locale du LECTEUR : le [pattern] 12 h / 24 h du système quand il est donné, sinon l'heure courte de [locale]. */
    public fun sinceClock(sinceMillis: Long, zone: ZoneId, locale: Locale, pattern: String? = null): String {
        val formatter = pattern?.let { DateTimeFormatter.ofPattern(it, locale) }
            ?: DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale)
        return formatter.format(Instant.ofEpochMilli(sinceMillis).atZone(zone))
    }

    /** Combien de temps [state] reste affichable à [nowMillis] ; `null` s'il ne l'est plus (ou n'existe pas). */
    public fun visibleFor(state: SleepState?, nowMillis: Long): Long? =
        state?.takeIf { it.isLiveAt(nowMillis) }?.let { it.expiresAtMillis - nowMillis }
}

/**
 * Qui voit quoi, côté CLIENT (la loi reste au serveur, ceci ne fait que choisir quoi PROPOSER) : le sommeil se partage
 * dès Proche (`device.sleep`), et seul un accord STOCKÉ l'ouvre — l'interrupteur n'est jamais pré-coché, au Proche comme
 * au Sang, et il ne vaut que sous l'accord global courant. Mon propre état ne m'est jamais montré.
 */
public object SleepPersonRules {
    public fun mayShare(level: RelationLevel): Boolean = level >= RelationLevel.CLOSE

    public fun checked(shared: Boolean, consentCurrent: Boolean): Boolean = shared && consentCurrent

    public fun shows(userId: String?, viewerId: String?): Boolean = !userId.isNullOrBlank() && userId != viewerId
}

/**
 * Quand MON appareil rapporte (#18740) : connecté et sous l'accord GLOBAL COURANT — rien tant qu'il n'est pas donné, ni
 * quand il n'est pas encore connu. Seuls les passages postérieurs au dernier envoyé partent (une correction manuelle
 * compte comme un envoi), et jamais un passage que la passerelle refuserait pour son âge.
 */
public object SleepReportPolicy {
    /** `SLEEP_CONFIG.maxReportAgeMinutes` (1 440), moins une marge d'horloge. */
    public const val MAX_REPORT_AGE_MS: Long = (24L * 60L - 5L) * 60_000L

    public fun mayReport(signedIn: Boolean, consentCurrent: Boolean?): Boolean = signedIn && consentCurrent == true

    public fun pending(transitions: List<SleepTransition>, lastSent: SleepTransition?, nowMillis: Long): List<SleepTransition> =
        transitions
            .filter { lastSent == null || it.sinceMillis > lastSent.sinceMillis }
            .filter { nowMillis - it.sinceMillis <= MAX_REPORT_AGE_MS }
}

/** Une annonce prête pour la SyncPill : qui, le libellé composé, et quand elle s'efface. */
public data class SleepPillItem(val id: String, val userId: String, val label: String, val expiresAtMs: Long)

/**
 * Les annonces « Awa : réveil à 7:05 » que la SyncPill fait défiler (#18740), règle du porteur : la pastille défile,
 * DISPARAÎT, et ne revient que sur un NOUVEL événement — jamais persistée. Une annonce déjà vue (même id) n'est jamais
 * rejouée, et UNE pastille par personne.
 */
public data class SleepPillAnnouncements(
    val items: List<SleepPillItem> = emptyList(),
    val seen: Set<String> = emptySet(),
) {
    public fun announce(id: String, userId: String, label: String, nowMs: Long): SleepPillAnnouncements {
        if (id in seen || label.isBlank()) return this
        val item = SleepPillItem(id, userId, label, nowMs + VISIBLE_MS)
        return copy(
            items = items.filterNot { it.userId == userId } + item,
            seen = (seen + id).toList().takeLast(SEEN_LIMIT).toSet(),
        )
    }

    public fun expire(nowMs: Long): SleepPillAnnouncements {
        val alive = items.filter { it.expiresAtMs > nowMs }
        return if (alive.size == items.size) this else copy(items = alive)
    }

    public fun nextExpiryMs(): Long? = items.minOfOrNull { it.expiresAtMs }

    public fun entries(): List<SyncPillEntry> = items.map { SyncPillEntry.forAnnouncement(it.id, it.label, SyncPillGlyph.SLEEP) }

    public companion object {
        public const val VISIBLE_MS: Long = SyncPillReducer.CLEAR_AFTER_MS

        private const val SEEN_LIMIT = 64

        public fun idOf(userId: String, announcement: SleepAnnouncement): String =
            "sleep:$userId:${announcement.kind.wire}:${announcement.atMillis}"
    }
}
