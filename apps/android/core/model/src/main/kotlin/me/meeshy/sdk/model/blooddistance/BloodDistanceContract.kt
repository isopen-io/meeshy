package me.meeshy.sdk.model.blooddistance

import java.time.Instant
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement

/**
 * LA DISTANCE D'UN SANG (#18752, PRX-01), côté Android — la lecture Kotlin de `packages/shared/types/blood-distance.ts`.
 * C'est la PASSERELLE qui la calcule depuis les deux positions déjà partagées et qui l'ARRONDIT : le client ne recalcule
 * rien, il la dit. Aucun rapport montant, aucun réglage propre (elle se coupe par les réglages de la position du Sang),
 * jamais un push, jamais une annonce SyncPill : une distance n'est pas un événement.
 *
 * Les charges DESCENDANTES sont tolérantes : un champ inconnu s'ignore, et un état illisible (palier inconnu, mètres
 * absents ou négatifs, date illisible) RETIRE l'état tenu — rien de périmé ne reste affiché. Passé `expiresAt`, un état ne
 * s'affiche plus.
 */
public enum class BloodDistanceBucket(public val wire: String) {
    NEAR("near"),
    METERS("meters"),
    KM("km");

    public companion object {
        public fun of(wire: String?): BloodDistanceBucket? = entries.firstOrNull { it.wire == wire }
    }
}

/** La distance ARRONDIE par le serveur : `meters` vaut 0 pour [BloodDistanceBucket.NEAR]. */
public data class BloodDistance(val meters: Int, val bucket: BloodDistanceBucket)

/** L'état servi d'UNE personne : sa distance, l'âge de la plus ancienne des deux positions, et quand il cesse d'être servi. */
public data class BloodDistanceState(
    val userId: String,
    val distance: BloodDistance,
    val measuredAtMillis: Long,
    val expiresAtMillis: Long,
) {
    public fun isLiveAt(nowMillis: Long): Boolean = nowMillis < expiresAtMillis
}

public sealed interface BloodDistanceEvent {
    public val userId: String

    /** `blood-distance:updated` — l'état servi REMPLACE celui tenu. */
    public data class Updated(val state: BloodDistanceState) : BloodDistanceEvent {
        override val userId: String get() = state.userId
    }

    /** `blood-distance:cleared` (ou un état illisible) — la distance ne m'est plus servie : elle disparaît. */
    public data class Cleared(override val userId: String) : BloodDistanceEvent
}

private fun String?.epochMillis(): Long? = this?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }

private fun String?.servedId(): String? = this?.trim()?.takeIf { it.isNotEmpty() }

@Serializable
public data class BloodDistanceValueWire(val meters: Int? = null, val bucket: String? = null) {
    public fun served(): BloodDistance? {
        val servedMeters = meters?.takeIf { it >= 0 } ?: return null
        val servedBucket = BloodDistanceBucket.of(bucket) ?: return null
        return BloodDistance(servedMeters, servedBucket)
    }
}

@Serializable
public data class BloodDistanceStateWire(
    val userId: String? = null,
    val distance: BloodDistanceValueWire? = null,
    val measuredAt: String? = null,
    val expiresAt: String? = null,
) {
    /** L'état borné, ou `null` hors contrat. */
    public fun served(): BloodDistanceState? {
        val id = userId.servedId() ?: return null
        val servedDistance = distance?.served() ?: return null
        val measured = measuredAt.epochMillis() ?: return null
        val expiry = expiresAt.epochMillis() ?: return null
        return BloodDistanceState(id, servedDistance, measured, expiry)
    }
}

/** `blood-distance:updated` — l'état servi ; illisible (un palier qu'un serveur plus récent ajoute), il RETIRE l'état tenu. */
@Serializable
public data class BloodDistanceUpdatedWire(
    val userId: String? = null,
    val state: BloodDistanceStateWire? = null,
) {
    public fun served(): BloodDistanceEvent? {
        val envelopeId = userId.servedId()
        val servedState = state?.served() ?: return envelopeId?.let(BloodDistanceEvent::Cleared)
        if (envelopeId != null && envelopeId != servedState.userId) return null
        return BloodDistanceEvent.Updated(servedState)
    }
}

/** `blood-distance:cleared` — la distance disparaît. */
@Serializable
public data class BloodDistanceClearedWire(val userId: String? = null) {
    public fun served(): BloodDistanceEvent.Cleared? = userId.servedId()?.let(BloodDistanceEvent::Cleared)
}

/** `GET /relations/distances` — les distances servies. Un élément illisible est écarté, pas fatal. */
@Serializable
public data class BloodDistanceSnapshotWire(val items: List<JsonElement> = emptyList()) {
    public fun served(json: Json): List<BloodDistanceState> = items.mapNotNull { item ->
        runCatching { json.decodeFromJsonElement(BloodDistanceStateWire.serializer(), item) }.getOrNull()?.served()
    }
}
