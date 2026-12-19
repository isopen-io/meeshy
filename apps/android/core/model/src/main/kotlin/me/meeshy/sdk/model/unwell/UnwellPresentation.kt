package me.meeshy.sdk.model.unwell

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
 * Ce que « je ne me sens pas bien » DIT (#18749) — lois pures, aucune ressource : « Ne se sent pas bien depuis 14:10 »
 * et « Tes Sangs sont prévenus depuis 14:10 » se composent dans la couche écran, sept langues.
 */
public object UnwellPresentation {
    /** Le début, à l'heure locale du LECTEUR : le [pattern] 12 h / 24 h du système quand il est donné, sinon l'heure courte de [locale]. */
    public fun sinceClock(sinceMillis: Long, zone: ZoneId, locale: Locale, pattern: String? = null): String {
        val formatter = pattern?.let { DateTimeFormatter.ofPattern(it, locale) }
            ?: DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale)
        return formatter.format(Instant.ofEpochMilli(sinceMillis).atZone(zone))
    }

    /** Combien de temps [state] reste affichable à [nowMillis] ; `null` s'il ne l'est plus (ou n'existe pas). */
    public fun visibleFor(state: UnwellState?, nowMillis: Long): Long? =
        state?.takeIf { it.isLive(nowMillis) }?.let { it.expiresAtMillis - nowMillis }
}

/**
 * Qui voit quoi, côté CLIENT (la loi reste au serveur, ceci ne fait que choisir quoi PROPOSER) : le malaise se partage aux
 * Sangs (`health.unwell`, BLOOD), servi par défaut une fois l'accord GLOBAL donné, et retirable pour UN Sang sans rien
 * rétrograder. Mon propre état n'est jamais rangé comme celui d'un autre.
 */
public object UnwellPersonRules {
    public fun mayShare(level: RelationLevel): Boolean = level >= RelationLevel.BLOOD

    public fun checked(shared: Boolean, consentCurrent: Boolean): Boolean = shared && consentCurrent

    public fun shows(userId: String?, viewerId: String?): Boolean = !userId.isNullOrBlank() && userId != viewerId
}

/** Ce que la section de « Moi » montre de l'accord global. */
public enum class UnwellConsentView {
    /** Pas encore lu : rien d'actif. */
    UNKNOWN,

    /** Refusé sous 15 ans déclarés : une phrase, aucun interrupteur actif. */
    MINOR,

    /** Jamais donné (ou retiré) : l'interrupteur, jamais pré-coché. */
    NEEDED,

    /** Donné sur un texte qui a changé : à redemander. */
    STALE,
    GRANTED,
    ;

    public companion object {
        public fun of(consent: UnwellConsent?, minorRefused: Boolean): UnwellConsentView = when {
            minorRefused -> MINOR
            consent == null -> UNKNOWN
            consent.isCurrent -> GRANTED
            consent.consentedAt != null -> STALE
            else -> NEEDED
        }
    }
}

/** Ce que fait le bouton, en UN tap : déclarer, « Ça va mieux », ouvrir l'accord, ou rien. */
public enum class UnwellGesture {
    DECLARE,
    BETTER,
    OPEN_CONSENT,
    NONE,
    ;

    public companion object {
        /** Un état déjà déclaré se lève toujours, même si l'accord a changé entre-temps. */
        public fun of(view: UnwellConsentView, own: OwnUnwell?, nowMillis: Long): UnwellGesture = when {
            own?.isLive(nowMillis) == true -> BETTER
            view == UnwellConsentView.GRANTED -> DECLARE
            view == UnwellConsentView.NEEDED || view == UnwellConsentView.STALE -> OPEN_CONSENT
            else -> NONE
        }
    }
}

public data class UnwellPillItem(val id: String, val userId: String, val label: String, val expiresAtMs: Long)

/**
 * Les annonces « Awa ne se sent pas bien » que la SyncPill fait défiler (#18749) : la pastille défile, DISPARAÎT, et ne
 * revient que sur un NOUVEL événement — jamais persistée, jamais un message de conversation. Rien pour une levée.
 */
public data class UnwellPillAnnouncements(
    val items: List<UnwellPillItem> = emptyList(),
    val seen: Set<String> = emptySet(),
) {
    public fun announce(id: String, userId: String, label: String, nowMs: Long): UnwellPillAnnouncements {
        if (id in seen || label.isBlank()) return this
        return copy(
            items = items.filterNot { it.userId == userId } + UnwellPillItem(id, userId, label, nowMs + VISIBLE_MS),
            seen = (seen + id).toList().takeLast(SEEN_LIMIT).toSet(),
        )
    }

    public fun expire(nowMs: Long): UnwellPillAnnouncements {
        val alive = items.filter { it.expiresAtMs > nowMs }
        return if (alive.size == items.size) this else copy(items = alive)
    }

    public fun nextExpiryMs(): Long? = items.minOfOrNull { it.expiresAtMs }

    public fun entries(): List<SyncPillEntry> = items.map { SyncPillEntry.forAnnouncement(it.id, it.label, SyncPillGlyph.UNWELL) }

    public companion object {
        public const val VISIBLE_MS: Long = SyncPillReducer.CLEAR_AFTER_MS

        private const val SEEN_LIMIT = 64

        public fun declaredId(userId: String, atMillis: Long): String = "unwell:$userId:declared:$atMillis"
    }
}
