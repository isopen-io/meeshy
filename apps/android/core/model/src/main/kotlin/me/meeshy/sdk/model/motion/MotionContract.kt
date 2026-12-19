package me.meeshy.sdk.model.motion

import java.time.Instant
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement

/**
 * LE MODE DE DÉPLACEMENT (#18742, TEL-06), côté Android — la lecture Kotlin de `packages/shared/types/motion.ts`. Même
 * forme qu'« en appel » (#18753) et que le sommeil (#18740). C'est l'APPAREIL qui lit le mode ; la passerelle juge, range
 * le dernier état et relaie aux Sangs qui y ont accès. Jamais un message de conversation, jamais un push, jamais une
 * annonce SyncPill : changer de mode n'est pas un événement.
 *
 * « Peut-être au volant » (ACT-02, #18754) n'est PAS une donnée : c'est une présentation du mode [MotionMode.AUTOMOTIVE]
 * ([MotionCallWarning]). Ni Android ni iOS ne distinguent le conducteur du passager.
 *
 * Les charges DESCENDANTES sont tolérantes : un champ inconnu s'ignore, et un état au mode inconnu RETIRE l'état tenu
 * (rien de périmé ne reste affiché). Un état porte `expiresAt` : passé ce délai, il ne s'affiche plus.
 */
public enum class MotionMode(public val wire: String) {
    WALKING("walking"),
    CYCLING("cycling"),
    AUTOMOTIVE("automotive"),
    TRANSIT("transit"),
    STATIONARY("stationary");

    public companion object {
        public fun of(wire: String?): MotionMode? = entries.firstOrNull { it.wire == wire }
    }
}

/** L'état servi d'UNE personne : son mode, depuis quand (arrondi à la minute), et quand il cesse d'être servi. */
public data class MotionState(
    val userId: String,
    val mode: MotionMode,
    val sinceMillis: Long,
    val expiresAtMillis: Long,
) {
    public fun isLiveAt(nowMillis: Long): Boolean = nowMillis < expiresAtMillis
}

public sealed interface MotionEvent {
    public val userId: String

    /** `motion:updated` — l'état servi REMPLACE celui tenu. */
    public data class Updated(val state: MotionState) : MotionEvent {
        override val userId: String get() = state.userId
    }

    /** `motion:cleared` (ou un état illisible) — l'état ne m'est plus servi : il disparaît. */
    public data class Cleared(override val userId: String) : MotionEvent
}

private fun String?.epochMillis(): Long? = this?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }

private fun String?.servedId(): String? = this?.trim()?.takeIf { it.isNotEmpty() }

@Serializable
public data class MotionStateWire(
    val userId: String? = null,
    val mode: String? = null,
    val since: String? = null,
    val expiresAt: String? = null,
) {
    /** L'état borné, ou `null` hors contrat (identité absente, mode inconnu, date illisible). */
    public fun served(): MotionState? {
        val id = userId.servedId() ?: return null
        val servedMode = MotionMode.of(mode) ?: return null
        val start = since.epochMillis() ?: return null
        val expiry = expiresAt.epochMillis() ?: return null
        return MotionState(id, servedMode, start, expiry)
    }
}

/** `motion:updated` — l'état servi ; illisible (un mode qu'un serveur plus récent ajoute), il RETIRE l'état tenu. */
@Serializable
public data class MotionUpdatedWire(
    val userId: String? = null,
    val state: MotionStateWire? = null,
) {
    public fun served(): MotionEvent? {
        val envelopeId = userId.servedId()
        val servedState = state?.served() ?: return envelopeId?.let(MotionEvent::Cleared)
        if (envelopeId != null && envelopeId != servedState.userId) return null
        return MotionEvent.Updated(servedState)
    }
}

/** `motion:cleared` — l'état disparaît. */
@Serializable
public data class MotionClearedWire(val userId: String? = null) {
    public fun served(): MotionEvent.Cleared? = userId.servedId()?.let(MotionEvent::Cleared)
}

/** `GET /relations/motion` — les états servis. Un élément illisible est écarté, pas fatal. */
@Serializable
public data class MotionSnapshotWire(val items: List<JsonElement> = emptyList()) {
    public fun served(json: Json): List<MotionState> = items.mapNotNull { item ->
        runCatching { json.decodeFromJsonElement(MotionStateWire.serializer(), item) }.getOrNull()?.served()
    }
}

/** Le corps de `POST /me/device/motion` : un mode et son début — rien d'autre (le schéma serveur est strict). */
@Serializable
public data class MotionReportBody(val mode: String, val since: String) {
    public companion object {
        public fun of(mode: MotionMode, sinceMillis: Long): MotionReportBody =
            MotionReportBody(mode.wire, Instant.ofEpochMilli(sinceMillis).toString())
    }
}

/** L'accusé d'un rapport : `recorded = false` quand rien n'a été rangé (autre appareil, partage coupé…). */
@Serializable
public data class MotionReportAckWire(val recorded: Boolean = false)

/** `GET|PUT /me/device/motion/settings` — la coupure GLOBALE ; absente de la réponse, elle reste inconnue (`null`). */
@Serializable
public data class MotionEmitterSettingsWire(val sharingEnabled: Boolean? = null)

/** Le corps de `PUT /me/device/motion/settings`, SANS défaut : l'encodeur tait les défauts, le schéma strict refuserait `{}`. */
@Serializable
public data class MotionEmitterSettingsBody(val sharingEnabled: Boolean)

/** `GET|PUT /relations/:userId/motion/settings` — ce que JE partage à l'autre. Absent : fermé (aucun défaut, Sang compris). */
@Serializable
public data class MotionPersonSettingsWire(val userId: String? = null, val shared: Boolean = false)

/** Le corps de `PUT /relations/:userId/motion/settings` (strict : `shared` seul). */
@Serializable
public data class MotionPersonSettingsBody(val shared: Boolean)

/** Les refus que le client distingue ; [dropsReport] : ce rapport ne passera jamais, inutile de le retenter. */
public enum class MotionRefusal(public val code: String, public val dropsReport: Boolean) {
    TOO_OLD("MOTION_REPORT_TOO_OLD", dropsReport = true),
    IN_FUTURE("MOTION_REPORT_IN_FUTURE", dropsReport = true),
    BUSY("MOTION_BUSY", dropsReport = false);

    public companion object {
        public fun of(code: String?): MotionRefusal? = entries.firstOrNull { it.code == code }
    }
}
