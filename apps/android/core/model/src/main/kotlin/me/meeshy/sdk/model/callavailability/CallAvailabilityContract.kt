package me.meeshy.sdk.model.callavailability

import java.time.Instant
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.push.PushPayload

/**
 * « DISPO POUR UN APPEL » (#18743, TEL-07), côté Android — la lecture Kotlin de `packages/shared/types/call-availability.ts`.
 * Une intention DÉCLARÉE, jamais déduite : le geste vaut accord. Une durée FERMÉE (« 1 heure », « Ce soir »), l'état
 * courant seul, et l'expiration silencieuse : le client masque à `until`. JAMAIS un message de conversation : la SyncPill
 * (qui défile puis disparaît), le push composé par le serveur, et la ligne de l'en-tête, de la fiche et du profil.
 *
 * Les charges DESCENDANTES sont tolérantes : une annonce ou une raison inconnue est ignorée (le champ, pas l'événement),
 * un état illisible RETIRE l'état tenu de la personne nommée.
 */
public object CallAvailabilityContract {
    /** `CALL_AVAILABILITY_PUSH_TYPE` : « Awa est dispo pour un appel ». */
    public const val AVAILABLE_PUSH_TYPE: String = "call_availability"

    /** `CALL_AVAILABILITY_ENDED_PUSH_TYPE` : la fin manuelle, poussée sous le même fil ; elle retire le statut. */
    public const val ENDED_PUSH_TYPE: String = "call_availability_ended"

    public val PUSH_TYPES: Set<String> = linkedSetOf(AVAILABLE_PUSH_TYPE, ENDED_PUSH_TYPE)

    /** La personne que le toucher d'un `call_availability` ouvre ; `null` pour tout autre push. */
    public fun availableUserId(data: Map<String, String>): String? = userIdOf(data["type"], data["userId"], AVAILABLE_PUSH_TYPE)

    /** Le même, lu depuis les extras d'un toucher de notification. */
    public fun availableUserId(payload: PushPayload): String? = userIdOf(payload.type, payload.userId, AVAILABLE_PUSH_TYPE)

    /** La personne dont la fin poussée retire le statut ; `null` pour tout autre push. */
    public fun endedUserId(data: Map<String, String>): String? = userIdOf(data["type"], data["userId"], ENDED_PUSH_TYPE)

    /**
     * La clé de LA bannière d'une personne : la pose et la fin la partagent, donc la fin REMPLACE la pose (app fermée) et
     * la retire (app ouverte). `null` pour tout autre push. Le fil serveur (`threadId`) est opaque : le client indexe par
     * la personne nommée.
     */
    public fun bannerKey(payload: PushPayload): String? =
        payload.userId?.trim()?.takeIf { it.isNotEmpty() && payload.type in PUSH_TYPES }?.let(::bannerKeyOf)

    public fun bannerKeyOf(userId: String): String = "call-availability:${userId.trim()}"

    private fun userIdOf(type: String?, userId: String?, expected: String): String? =
        userId?.trim()?.takeIf { it.isNotEmpty() && type == expected }
}

/** Les deux durées FERMÉES de la pose (`CALL_AVAILABILITY_DURATIONS`). */
public enum class CallAvailabilityDuration(public val wire: String) {
    HOUR("hour"),
    EVENING("evening"),
}

/** `CALL_AVAILABILITY_CLEARED_REASONS`. Une raison inconnue vaut `null` : le champ est ignoré, jamais l'événement. */
public enum class CallAvailabilityClearedReason(public val wire: String) {
    ENDED("ended"),
    WITHDRAWN("withdrawn"),
    ;

    public companion object {
        public fun of(wire: String?): CallAvailabilityClearedReason? = entries.firstOrNull { it.wire == wire }
    }
}

/** Le statut servi à UN lecteur : depuis quand (à la minute), et jusqu'à quand (minute supérieure). */
public data class CallAvailabilityState(val userId: String, val sinceMillis: Long, val untilMillis: Long) {
    public fun isLive(nowMillis: Long): Boolean = nowMillis < untilMillis
}

/** MON statut, tel que l'accusé de ma pose ou `GET /me/call-availability` le rend : jamais rangé avec ceux des autres. */
public data class OwnCallAvailability(val sinceMillis: Long, val untilMillis: Long) {
    public fun isLive(nowMillis: Long): Boolean = nowMillis < untilMillis
}

/** Ce qu'un événement apporte : le statut (et l'instant de l'annonce qui défile), ou son effacement. */
public sealed interface CallAvailabilityEvent {
    public val userId: String

    /** `call-availability:updated` ; [announcedAtMillis] non nul quand l'annonce doit défiler. */
    public data class Updated(val state: CallAvailabilityState, val announcedAtMillis: Long?) : CallAvailabilityEvent {
        override val userId: String get() = state.userId
    }

    /** `call-availability:cleared` (ou un état illisible) : le statut disparaît. Aucune annonce. */
    public data class Cleared(override val userId: String, val reason: CallAvailabilityClearedReason?) : CallAvailabilityEvent
}

internal fun String?.callAvailabilityMillis(): Long? = this?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }

private fun String?.servedId(): String? = this?.trim()?.takeIf { it.isNotEmpty() }

private val TOLERANT: Json = Json {
    ignoreUnknownKeys = true
    isLenient = true
    explicitNulls = false
    coerceInputValues = true
}

@Serializable
public data class CallAvailabilityStateWire(val userId: String? = null, val since: String? = null, val until: String? = null) {
    /** Le statut borné, ou `null` si la charge sort du contrat (identité absente, date illisible). */
    public fun served(): CallAvailabilityState? {
        val id = userId.servedId() ?: return null
        val start = since.callAvailabilityMillis() ?: return null
        val end = until.callAvailabilityMillis() ?: return null
        return CallAvailabilityState(id, start, end)
    }
}

@Serializable
public data class CallAvailabilityAnnouncementWire(val kind: String? = null, val at: String? = null) {
    public fun servedAt(): Long? = if (kind == "available") at.callAvailabilityMillis() else null
}

private fun JsonElement?.asState(): CallAvailabilityState? =
    this?.takeIf { it is JsonObject }
        ?.let { runCatching { TOLERANT.decodeFromJsonElement(CallAvailabilityStateWire.serializer(), it) }.getOrNull() }
        ?.served()

private fun JsonElement?.announcedAt(): Long? =
    this?.takeIf { it is JsonObject }
        ?.let { runCatching { TOLERANT.decodeFromJsonElement(CallAvailabilityAnnouncementWire.serializer(), it) }.getOrNull() }
        ?.servedAt()

/** `call-availability:updated` — le statut (il remplace le précédent), et l'annonce quand elle doit défiler. */
@Serializable
public data class CallAvailabilityUpdatedWire(
    val userId: String? = null,
    val state: JsonElement? = null,
    val announcement: JsonElement? = null,
) {
    public fun served(): CallAvailabilityEvent? {
        val id = userId.servedId() ?: return null
        val servedState = state.asState()?.takeIf { it.userId == id } ?: return CallAvailabilityEvent.Cleared(id, reason = null)
        return CallAvailabilityEvent.Updated(servedState, announcement.announcedAt())
    }
}

/** `call-availability:cleared` — le statut disparaît ; une raison inconnue est ignorée. */
@Serializable
public data class CallAvailabilityClearedWire(val userId: String? = null, val reason: String? = null) {
    public fun served(): CallAvailabilityEvent.Cleared? =
        userId.servedId()?.let { CallAvailabilityEvent.Cleared(it, CallAvailabilityClearedReason.of(reason)) }
}

/** `GET /relations/call-availability` — le rattrapage. Un élément illisible est écarté, pas fatal. */
@Serializable
public data class CallAvailabilitySnapshotWire(val items: List<JsonElement> = emptyList()) {
    public fun served(json: Json): List<CallAvailabilityState> = items.mapNotNull { item ->
        item.takeIf { it is JsonObject }
            ?.let { runCatching { json.decodeFromJsonElement(CallAvailabilityStateWire.serializer(), it) }.getOrNull() }
            ?.served()
    }
}

/** `PUT /me/call-availability` (strict) : une durée FERMÉE et le fuseau IANA de l'appareil, rien d'autre. */
@Serializable
public data class CallAvailabilitySetBody(val until: String, val timezone: String) {
    public companion object {
        public fun of(duration: CallAvailabilityDuration, timezone: String): CallAvailabilitySetBody = CallAvailabilitySetBody(duration.wire, timezone)
    }
}

/** L'accusé de la pose : `recorded: false` quand un statut était déjà posé (seule sa fin est remplacée). */
@Serializable
public data class CallAvailabilitySetAckWire(
    val recorded: Boolean = false,
    val since: String? = null,
    val availableUntil: String? = null,
    val servedCount: Int = 0,
) {
    public fun own(): OwnCallAvailability? {
        val start = since.callAvailabilityMillis() ?: return null
        val end = availableUntil.callAvailabilityMillis() ?: return null
        return OwnCallAvailability(start, end)
    }
}

/** L'accusé de « Plus dispo » : `cleared: false` quand aucun statut n'était posé. */
@Serializable
public data class CallAvailabilityClearAckWire(val cleared: Boolean = false)

/** `GET /me/call-availability` — MON statut, relu sur chacun de mes appareils. */
@Serializable
public data class CallAvailabilityMineWire(val available: Boolean = false, val since: String? = null, val availableUntil: String? = null) {
    public fun own(): OwnCallAvailability? {
        if (!available) return null
        val start = since.callAvailabilityMillis() ?: return null
        val end = availableUntil.callAvailabilityMillis() ?: return null
        return OwnCallAvailability(start, end)
    }
}

/** `GET|PUT /relations/:userId/call-availability/settings` — servi par défaut dès Ami ; `false` exclut cette personne. */
@Serializable
public data class CallAvailabilityPersonSettingsWire(val userId: String? = null, val shared: Boolean = true)

/** Le corps de `PUT /relations/:userId/call-availability/settings` (strict : `shared` seul). */
@Serializable
public data class CallAvailabilityPersonSettingsBody(val shared: Boolean)

/** Les refus que la passerelle nomme. */
public enum class CallAvailabilityRefusal(public val code: String) {
    /** 503 : rejouer ; une exclusion est alors déjà écrite. */
    BUSY("CALL_AVAILABILITY_BUSY"),
    ;

    public companion object {
        public fun of(code: String?): CallAvailabilityRefusal? = entries.firstOrNull { it.code == code }
    }
}

/**
 * L'issue d'une exclusion par personne. `CALL_AVAILABILITY_BUSY` (503) arrive l'exclusion DÉJÀ écrite : l'interrupteur garde
 * la valeur choisie et l'écran invite à réessayer — jamais de retour arrière.
 */
public enum class CallAvailabilityShareOutcome(public val keepsSwitch: Boolean) {
    SAVED(keepsSwitch = true),
    BUSY(keepsSwitch = true),
    FAILED(keepsSwitch = false),
    ;

    public companion object {
        public fun of(succeeded: Boolean, refusal: CallAvailabilityRefusal?): CallAvailabilityShareOutcome = when {
            succeeded -> SAVED
            refusal == CallAvailabilityRefusal.BUSY -> BUSY
            else -> FAILED
        }
    }
}
