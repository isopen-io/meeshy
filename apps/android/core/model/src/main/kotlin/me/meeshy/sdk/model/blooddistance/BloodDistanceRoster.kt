package me.meeshy.sdk.model.blooddistance

import java.time.Instant
import kotlinx.serialization.Serializable

/**
 * Les distances qu'on me sert, par personne — la réduction PURE du magasin Android (#18752), patron de `MotionRoster`
 * (#18742). Valeur immuable : le magasin la remplace, il ne la mute pas.
 *
 * - `blood-distance:updated` REMPLACE l'état tenu ; `blood-distance:cleared` l'efface ;
 * - le rattrapage (`GET /relations/distances`) fait foi, SAUF pour les personnes qu'un événement a touchées APRÈS le départ
 *   de la requête ([mark], [touched]) ;
 * - un état expiré ne se lit plus ([stateOf]).
 */
public data class BloodDistanceRoster(
    val byUser: Map<String, BloodDistanceState> = emptyMap(),
    val mark: Long = 0L,
    val touched: Map<String, Long> = emptyMap(),
) {
    public fun stateOf(userId: String?, nowMillis: Long): BloodDistanceState? =
        userId?.let(byUser::get)?.takeIf { it.isLiveAt(nowMillis) }

    public fun apply(event: BloodDistanceEvent): BloodDistanceRoster = when (event) {
        is BloodDistanceEvent.Updated -> touch(event.userId, byUser + (event.userId to event.state))
        is BloodDistanceEvent.Cleared -> touch(event.userId, byUser - event.userId)
    }

    /** Le rattrapage, parti quand le compteur valait [since] : il remplace tout, sauf qui a bougé depuis. */
    public fun reconcile(items: List<BloodDistanceState>, since: Long): BloodDistanceRoster {
        val movedSince = touched.filterValues { it > since }.keys
        val served = items.filterNot { it.userId in movedSince }.associateBy { it.userId }
        val kept = byUser.filterKeys { it in movedSince }
        return copy(byUser = served + kept, touched = touched.filterValues { it > since })
    }

    private fun touch(userId: String, next: Map<String, BloodDistanceState>): BloodDistanceRoster =
        copy(byUser = next, mark = mark + 1, touched = touched + (userId to mark + 1))
}

/** La forme rangée d'un état servi : ce que [served] relit à l'identique. */
@Serializable
public data class BloodDistanceStoredState(
    val userId: String,
    val meters: Int,
    val bucket: String,
    val measuredAt: String,
    val expiresAt: String,
) {
    public fun served(): BloodDistanceState? =
        BloodDistanceStateWire(userId, BloodDistanceValueWire(meters, bucket), measuredAt, expiresAt).served()
}

/** Le dernier roster servi, rangé sur l'appareil PAR COMPTE : la distance se peint dès le démarrage à froid, sauf expirée. */
@Serializable
public data class BloodDistanceRosterSnapshot(val viewerId: String, val items: List<BloodDistanceStoredState> = emptyList()) {
    public fun restore(viewerId: String?, nowMillis: Long): BloodDistanceRoster {
        if (viewerId == null || viewerId != this.viewerId) return BloodDistanceRoster()
        val live = items.mapNotNull { it.served() }.filter { it.isLiveAt(nowMillis) && it.userId != viewerId }
        return BloodDistanceRoster(byUser = live.associateBy { it.userId })
    }

    public companion object {
        public fun of(viewerId: String, roster: BloodDistanceRoster): BloodDistanceRosterSnapshot =
            BloodDistanceRosterSnapshot(viewerId, roster.byUser.values.map { it.stored() })
    }
}

private fun Long.iso(): String = Instant.ofEpochMilli(this).toString()

public fun BloodDistanceState.stored(): BloodDistanceStoredState =
    BloodDistanceStoredState(userId, distance.meters, distance.bucket.wire, measuredAtMillis.iso(), expiresAtMillis.iso())
