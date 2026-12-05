package me.meeshy.sdk.model.dailyactivity

import java.time.Instant
import java.time.LocalDate
import java.time.format.DateTimeParseException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * MES PAS DU JOUR (#18750, SAN-04), côté Android — la lecture Kotlin de `packages/shared/types/activity.ts`. Donnée de
 * santé PAR INFÉRENCE (art. 9 RGPD) : rien ne part sans l'accord GLOBAL, versionné et PROPRE de la personne ; chaque Sang
 * est servi par défaut une fois l'accord donné, et chacun peut être exclu. Les pas arrondis à la centaine, la distance à
 * 100 m quand l'appareil la connaît (jamais sur Android sans Health Connect), la journée seulement. AUCUN push, aucune
 * annonce SyncPill : l'état de l'en-tête, de la fiche et du profil.
 *
 * Les charges DESCENDANTES sont tolérantes : un état illisible RETIRE l'état tenu de la personne nommée.
 */
public object DailyActivityContract {
    /** `ACTIVITY_CONFIG.maxSteps` : au-delà, la passerelle refuse le rapport. */
    public const val MAX_STEPS: Int = 200_000

    /** `ACTIVITY_CONFIG.stepsGranularity` : les pas se gardent à la centaine inférieure. */
    public const val STEPS_GRANULARITY: Int = 100

    /**
     * `ACTIVITY_CONFIG.graceAfterMidnightMinutes` : la passerelle sert l'état jusqu'à minuit local de l'émetteur PLUS ce
     * délai. Le lecteur cesse de le montrer à `expiresAt` moins ce délai : le jour de l'émetteur est fini.
     */
    public const val GRACE_AFTER_MIDNIGHT_MINUTES: Int = 120

    public const val GRACE_AFTER_MIDNIGHT_MS: Long = GRACE_AFTER_MIDNIGHT_MINUTES * 60_000L
}

/**
 * L'état servi à UN Sang : le jour LOCAL de l'émetteur, ses pas et sa distance arrondis (`null` = inconnue), le dernier
 * changement et la fin de service.
 */
public data class DailyActivityState(
    val userId: String,
    val day: String,
    val steps: Int,
    val distanceMeters: Int?,
    val updatedAtMillis: Long,
    val expiresAtMillis: Long,
) {
    /** Le jour de l'émetteur est fini : on ne montre plus « aujourd'hui » (la passerelle expire de toute façon). */
    public val visibleUntilMillis: Long get() = expiresAtMillis - DailyActivityContract.GRACE_AFTER_MIDNIGHT_MS

    public fun isLive(nowMillis: Long): Boolean = nowMillis < visibleUntilMillis

    /** Ce rapport remplace-t-il [held] ? Un jour antérieur ou un changement plus ancien du même jour est un rejeu. */
    public fun supersedes(held: DailyActivityState?): Boolean = when {
        held == null -> true
        held.day != day -> day > held.day
        else -> updatedAtMillis >= held.updatedAtMillis
    }
}

/** Ce qu'un événement apporte : l'état, ou son effacement. */
public sealed interface DailyActivityEvent {
    public val userId: String

    /** `activity:updated` : l'état remplace le précédent. */
    public data class Updated(val state: DailyActivityState) : DailyActivityEvent {
        override val userId: String get() = state.userId
    }

    /** `activity:cleared` (ou un état illisible) : l'état disparaît. */
    public data class Cleared(override val userId: String) : DailyActivityEvent
}

internal fun String?.activityMillis(): Long? = this?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }

private fun String?.servedId(): String? = this?.trim()?.takeIf { it.isNotEmpty() }

private fun String?.calendarDay(): String? = this?.takeIf { DAY_SHAPE.matches(it) }?.takeIf {
    try {
        LocalDate.parse(it).toString() == it
    } catch (_: DateTimeParseException) {
        false
    }
}

private val DAY_SHAPE = Regex("^\\d{4}-\\d{2}-\\d{2}$")

private val TOLERANT: Json = Json {
    ignoreUnknownKeys = true
    isLenient = true
    explicitNulls = false
    coerceInputValues = true
}

@Serializable
public data class DailyActivityStateWire(
    val userId: String? = null,
    val day: String? = null,
    val steps: Int? = null,
    val distanceMeters: Int? = null,
    val updatedAt: String? = null,
    val expiresAt: String? = null,
) {
    /** L'état borné, ou `null` si la charge sort du contrat (identité, jour, nombre ou date illisible). */
    public fun served(): DailyActivityState? {
        val id = userId.servedId() ?: return null
        val servedDay = day.calendarDay() ?: return null
        val servedSteps = steps?.takeIf { it >= 0 } ?: return null
        val distance = distanceMeters?.let { it.takeIf { meters -> meters >= 0 } ?: return null }
        val changed = updatedAt.activityMillis() ?: return null
        val end = expiresAt.activityMillis() ?: return null
        return DailyActivityState(id, servedDay, servedSteps, distance, changed, end)
    }
}

private fun JsonElement?.asState(): DailyActivityState? =
    this?.takeIf { it is JsonObject }
        ?.let { runCatching { TOLERANT.decodeFromJsonElement(DailyActivityStateWire.serializer(), it) }.getOrNull() }
        ?.served()

/** `activity:updated` — l'état servi. Un état illisible retire l'état tenu. */
@Serializable
public data class DailyActivityUpdatedWire(val userId: String? = null, val state: JsonElement? = null) {
    public fun served(): DailyActivityEvent? {
        val id = userId.servedId() ?: return null
        val servedState = state.asState()?.takeIf { it.userId == id } ?: return DailyActivityEvent.Cleared(id)
        return DailyActivityEvent.Updated(servedState)
    }
}

/** `activity:cleared` — l'état disparaît. */
@Serializable
public data class DailyActivityClearedWire(val userId: String? = null) {
    public fun served(): DailyActivityEvent.Cleared? = userId.servedId()?.let { DailyActivityEvent.Cleared(it) }
}

/** `GET /relations/activity` — les états servis. Un élément illisible est écarté, pas fatal. */
@Serializable
public data class DailyActivitySnapshotWire(val items: List<JsonElement> = emptyList()) {
    public fun served(json: Json): List<DailyActivityState> = items.mapNotNull { item ->
        item.takeIf { it is JsonObject }
            ?.let { runCatching { json.decodeFromJsonElement(DailyActivityStateWire.serializer(), it) }.getOrNull() }
            ?.served()
    }
}

/** L'accord GLOBAL : daté ET donné sur la version COURANTE du texte — un texte changé se reconsent. */
public data class DailyActivityConsent(val consentedAt: String?, val consentVersion: String?, val currentVersion: String?) {
    public val isCurrent: Boolean get() = consentedAt != null && currentVersion != null && consentVersion == currentVersion
}

/** `GET|PUT /me/device/activity/settings`. */
@Serializable
public data class DailyActivityConsentWire(
    val consentedAt: String? = null,
    val consentVersion: String? = null,
    val currentVersion: String? = null,
) {
    public fun served(): DailyActivityConsent =
        DailyActivityConsent(consentedAt.servedId(), consentVersion.servedId(), currentVersion.servedId())
}

/** L'accord, SANS défaut : l'encodeur tait les défauts, et le schéma strict refuserait un `consented` absent. */
@Serializable
public data class DailyActivityConsentGrantBody(val consented: Boolean, val version: String) {
    public companion object {
        public fun of(version: String): DailyActivityConsentGrantBody = DailyActivityConsentGrantBody(consented = true, version = version)
    }
}

/** Le retrait : `{ consented: false }`, rien d'autre. */
@Serializable
public data class DailyActivityConsentWithdrawBody(val consented: Boolean) {
    public companion object {
        public fun of(): DailyActivityConsentWithdrawBody = DailyActivityConsentWithdrawBody(consented = false)
    }
}

/**
 * `POST /me/device/activity` (strict) : le jour LOCAL, les pas, la distance si l'appareil la connaît — absente sinon —, le
 * fuseau IANA. Rien d'autre.
 */
@Serializable
public data class DailyActivityReportBody(
    val day: String,
    val steps: Int,
    val distanceMeters: Int? = null,
    val timezone: String,
)

/** L'accusé du rapport : `recorded` quand la valeur ARRONDIE servie a changé ; les valeurs servies. */
@Serializable
public data class DailyActivityReportAckWire(val recorded: Boolean = false, val steps: Int = 0, val distanceMeters: Int? = null)

/** `GET|PUT /relations/:userId/activity/settings` — ce que JE partage à l'autre. Absent : fermé. */
@Serializable
public data class DailyActivityPersonSettingsWire(val userId: String? = null, val shared: Boolean = false)

/** Le corps de `PUT /relations/:userId/activity/settings` (strict : `shared` seul). */
@Serializable
public data class DailyActivityPersonSettingsBody(val shared: Boolean)

/** Les refus que la passerelle nomme. */
public enum class DailyActivityRefusal(public val code: String) {
    /** Pas d'accord, ou version périmée : rien ne part. */
    CONSENT_REQUIRED("ACTIVITY_CONSENT_REQUIRED"),

    /** Moins de 15 ans déclarés. */
    MINOR("ACTIVITY_CONSENT_MINOR"),
    VERSION_STALE("ACTIVITY_CONSENT_VERSION_STALE"),

    /** Retenter plus tard ; au retrait, l'accord est déjà effacé. */
    BUSY("ACTIVITY_BUSY"),

    /** Le jour rapporté n'est pas le jour local en cours : ce rapport ne sera jamais pris. */
    WRONG_DAY("ACTIVITY_REPORT_WRONG_DAY");

    public companion object {
        public fun of(code: String?): DailyActivityRefusal? = entries.firstOrNull { it.code == code }
    }
}

/**
 * L'issue d'une exclusion par personne (`PUT /relations/:userId/activity/settings`). `ACTIVITY_BUSY` (503) arrive
 * l'exclusion DÉJÀ écrite (seul l'effacement chez le Sang reste à rejouer) : l'interrupteur garde la valeur choisie et
 * l'écran invite à réessayer — jamais de retour arrière.
 */
public enum class DailyActivityShareOutcome(public val keepsSwitch: Boolean) {
    SAVED(keepsSwitch = true),
    BUSY(keepsSwitch = true),
    FAILED(keepsSwitch = false),
    ;

    public companion object {
        public fun of(succeeded: Boolean, refusal: DailyActivityRefusal?): DailyActivityShareOutcome = when {
            succeeded -> SAVED
            refusal == DailyActivityRefusal.BUSY -> BUSY
            else -> FAILED
        }
    }
}
