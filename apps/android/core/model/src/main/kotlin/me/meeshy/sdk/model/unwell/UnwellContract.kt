package me.meeshy.sdk.model.unwell

import java.time.Instant
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.push.PushPayload

/**
 * « JE NE ME SENS PAS BIEN » (#18749, SAN-02), côté Android — la lecture Kotlin de `packages/shared/types/unwell.ts`.
 * Donnée de santé (art. 9 RGPD) : rien ne part sans l'accord GLOBAL, versionné et PROPRE de la personne ; chaque Sang
 * est servi par défaut une fois l'accord donné, et chacun peut être exclu. Un état FERMÉ, aucun texte libre, 12 h au
 * plus. JAMAIS un message de conversation : la SyncPill (qui défile puis disparaît), le push NEUTRE, et l'état de
 * l'en-tête, de la fiche et du profil, qui respecte `expiresAt`.
 *
 * Les charges DESCENDANTES sont tolérantes : une annonce ou une raison inconnue est ignorée (le champ, pas l'événement),
 * un état illisible RETIRE l'état tenu de la personne nommée.
 */
public object UnwellContract {
    /** `CIRCLE_SIGNAL_PUSH_TYPE` : « {nom} a besoin de toi » — aucun mot de santé chez Google. */
    public const val CIRCLE_SIGNAL_PUSH_TYPE: String = "circle_signal"

    /** `CIRCLE_SIGNAL_CLEARED_PUSH_TYPE` : la levée, poussée sous le même fil ; elle retire l'état comme `unwell:cleared`. */
    public const val CIRCLE_SIGNAL_CLEARED_PUSH_TYPE: String = "circle_signal_cleared"

    public val PUSH_TYPES: Set<String> = linkedSetOf(CIRCLE_SIGNAL_PUSH_TYPE, CIRCLE_SIGNAL_CLEARED_PUSH_TYPE)

    /** La personne que le toucher d'un `circle_signal` ouvre ; `null` pour tout autre push. */
    public fun signalUserId(data: Map<String, String>): String? = userIdOf(data, CIRCLE_SIGNAL_PUSH_TYPE)

    /** Le même, lu depuis les extras d'un toucher de notification. */
    public fun signalUserId(payload: PushPayload): String? =
        payload.userId?.trim()?.takeIf { it.isNotEmpty() && payload.type == CIRCLE_SIGNAL_PUSH_TYPE }

    /** La personne dont la levée poussée retire l'état ; `null` pour tout autre push. */
    public fun clearedUserId(data: Map<String, String>): String? = userIdOf(data, CIRCLE_SIGNAL_CLEARED_PUSH_TYPE)

    private fun userIdOf(data: Map<String, String>, type: String): String? =
        data["userId"]?.trim()?.takeIf { it.isNotEmpty() && data["type"] == type }
}

/** `UNWELL_CLEARED_REASONS`. Une raison inconnue de ce client vaut `null` : le champ est ignoré, jamais l'événement. */
public enum class UnwellClearedReason(public val wire: String) {
    BETTER("better"),
    WITHDRAWN("withdrawn");

    public companion object {
        public fun of(wire: String?): UnwellClearedReason? = entries.firstOrNull { it.wire == wire }
    }
}

/** L'état servi à UN Sang : depuis quand (à la minute), et quand il cesse d'être servi. */
public data class UnwellState(val userId: String, val sinceMillis: Long, val expiresAtMillis: Long) {
    public fun isLive(nowMillis: Long): Boolean = nowMillis < expiresAtMillis
}

/** Mon propre état, tel que l'accusé de ma déclaration le rend : jamais rangé avec ceux des autres. */
public data class OwnUnwell(val sinceMillis: Long, val expiresAtMillis: Long) {
    public fun isLive(nowMillis: Long): Boolean = nowMillis < expiresAtMillis
}

/** Ce qu'un événement apporte : l'état (et l'instant de l'annonce qui défile), ou son effacement. */
public sealed interface UnwellEvent {
    public val userId: String

    /** `unwell:declared` ; [announcedAtMillis] non nul quand l'annonce doit défiler. */
    public data class Declared(val state: UnwellState, val announcedAtMillis: Long?) : UnwellEvent {
        override val userId: String get() = state.userId
    }

    /** `unwell:cleared` (ou un état illisible) : l'état disparaît. Aucune annonce. */
    public data class Cleared(override val userId: String, val reason: UnwellClearedReason?) : UnwellEvent
}

internal fun String?.unwellMillis(): Long? = this?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }

private fun String?.servedId(): String? = this?.trim()?.takeIf { it.isNotEmpty() }

private val TOLERANT: Json = Json {
    ignoreUnknownKeys = true
    isLenient = true
    explicitNulls = false
    coerceInputValues = true
}

@Serializable
public data class UnwellStateWire(val userId: String? = null, val since: String? = null, val expiresAt: String? = null) {
    /** L'état borné, ou `null` si la charge sort du contrat (identité absente, date illisible). */
    public fun served(): UnwellState? {
        val id = userId.servedId() ?: return null
        val start = since.unwellMillis() ?: return null
        val end = expiresAt.unwellMillis() ?: return null
        return UnwellState(id, start, end)
    }
}

@Serializable
public data class UnwellAnnouncementWire(val kind: String? = null, val at: String? = null) {
    public fun servedAt(): Long? = if (kind == "declared") at.unwellMillis() else null
}

private fun JsonElement?.asState(): UnwellState? =
    this?.takeIf { it is JsonObject }
        ?.let { runCatching { TOLERANT.decodeFromJsonElement(UnwellStateWire.serializer(), it) }.getOrNull() }
        ?.served()

private fun JsonElement?.announcedAt(): Long? =
    this?.takeIf { it is JsonObject }
        ?.let { runCatching { TOLERANT.decodeFromJsonElement(UnwellAnnouncementWire.serializer(), it) }.getOrNull() }
        ?.servedAt()

/** `unwell:declared` — l'état servi, et l'annonce quand elle doit défiler. Un état illisible retire l'état tenu. */
@Serializable
public data class UnwellDeclaredWire(
    val userId: String? = null,
    val state: JsonElement? = null,
    val announcement: JsonElement? = null,
) {
    public fun served(): UnwellEvent? {
        val id = userId.servedId() ?: return null
        val servedState = state.asState()?.takeIf { it.userId == id } ?: return UnwellEvent.Cleared(id, reason = null)
        return UnwellEvent.Declared(servedState, announcement.announcedAt())
    }
}

/** `unwell:cleared` — l'état disparaît ; une raison inconnue est ignorée. */
@Serializable
public data class UnwellClearedWire(val userId: String? = null, val reason: String? = null) {
    public fun served(): UnwellEvent.Cleared? = userId.servedId()?.let { UnwellEvent.Cleared(it, UnwellClearedReason.of(reason)) }
}

/** `GET /relations/unwell` — les états servis. Un élément illisible est écarté, pas fatal. */
@Serializable
public data class UnwellSnapshotWire(val items: List<JsonElement> = emptyList()) {
    public fun served(json: Json): List<UnwellState> = items.mapNotNull { item ->
        item.takeIf { it is JsonObject }
            ?.let { runCatching { json.decodeFromJsonElement(UnwellStateWire.serializer(), it) }.getOrNull() }
            ?.served()
    }
}

/** L'accord GLOBAL : daté ET donné sur la version COURANTE du texte — un texte changé se reconsent. */
public data class UnwellConsent(val consentedAt: String?, val consentVersion: String?, val currentVersion: String?) {
    public val isCurrent: Boolean get() = consentedAt != null && currentVersion != null && consentVersion == currentVersion
}

/** `GET|PUT /me/health/unwell/settings`. */
@Serializable
public data class UnwellConsentWire(
    val consentedAt: String? = null,
    val consentVersion: String? = null,
    val currentVersion: String? = null,
) {
    public fun served(): UnwellConsent = UnwellConsent(consentedAt.servedId(), consentVersion.servedId(), currentVersion.servedId())
}

/** L'accord, SANS défaut : l'encodeur tait les défauts, et le schéma strict refuserait un `consented` absent. */
@Serializable
public data class UnwellConsentGrantBody(val consented: Boolean, val version: String) {
    public companion object {
        public fun of(version: String): UnwellConsentGrantBody = UnwellConsentGrantBody(consented = true, version = version)
    }
}

/** Le retrait : `{ consented: false }`, rien d'autre. */
@Serializable
public data class UnwellConsentWithdrawBody(val consented: Boolean) {
    public companion object {
        public fun of(): UnwellConsentWithdrawBody = UnwellConsentWithdrawBody(consented = false)
    }
}

/** `POST /me/health/unwell` : un état FERMÉ, rien d'autre — ni texte, ni symptôme, ni heure. */
@Serializable
public data class UnwellDeclareBody(val state: String) {
    public companion object {
        public fun unwell(): UnwellDeclareBody = UnwellDeclareBody(state = "unwell")
    }
}

/** L'accusé d'une déclaration : `recorded: false` quand un état était déjà déclaré (rien n'est repoussé). */
@Serializable
public data class UnwellDeclareAckWire(
    val recorded: Boolean = false,
    val since: String? = null,
    val expiresAt: String? = null,
    val servedCount: Int = 0,
) {
    public fun own(): OwnUnwell? {
        val start = since.unwellMillis() ?: return null
        val end = expiresAt.unwellMillis() ?: return null
        return OwnUnwell(start, end)
    }
}

/** L'accusé de « Ça va mieux » : `cleared: false` quand aucun état n'était déclaré. */
@Serializable
public data class UnwellClearAckWire(val cleared: Boolean = false)

/** `GET|PUT /relations/:userId/unwell/settings` — ce que JE partage à l'autre. Absent : fermé. */
@Serializable
public data class UnwellPersonSettingsWire(val userId: String? = null, val shared: Boolean = false)

/** Le corps de `PUT /relations/:userId/unwell/settings` (strict : `shared` seul). */
@Serializable
public data class UnwellPersonSettingsBody(val shared: Boolean)

/** Les refus que la passerelle nomme. */
public enum class UnwellRefusal(public val code: String) {
    /** Pas d'accord, ou version périmée : ouvrir l'accord. */
    CONSENT_REQUIRED("UNWELL_CONSENT_REQUIRED"),

    /** Moins de 15 ans déclarés. */
    MINOR("UNWELL_CONSENT_MINOR"),
    VERSION_STALE("UNWELL_CONSENT_VERSION_STALE"),

    /** Retenter ; au retrait, l'accord est déjà effacé. */
    BUSY("UNWELL_BUSY");

    public companion object {
        public fun of(code: String?): UnwellRefusal? = entries.firstOrNull { it.code == code }
    }
}

/**
 * L'issue d'une exclusion par personne (`PUT /relations/:userId/unwell/settings`). `UNWELL_BUSY` (503) arrive
 * l'exclusion DÉJÀ écrite : l'interrupteur garde la valeur choisie et l'écran invite à réessayer — jamais de retour arrière.
 */
public enum class UnwellShareOutcome(public val keepsSwitch: Boolean) {
    SAVED(keepsSwitch = true),
    BUSY(keepsSwitch = true),
    FAILED(keepsSwitch = false),
    ;

    public companion object {
        public fun of(succeeded: Boolean, refusal: UnwellRefusal?): UnwellShareOutcome = when {
            succeeded -> SAVED
            refusal == UnwellRefusal.BUSY -> BUSY
            else -> FAILED
        }
    }
}
