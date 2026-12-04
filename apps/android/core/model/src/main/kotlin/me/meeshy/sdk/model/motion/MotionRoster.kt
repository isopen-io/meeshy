package me.meeshy.sdk.model.motion

import java.time.Instant
import kotlinx.serialization.Serializable

/**
 * Les modes de déplacement qu'on me sert, par personne — la réduction PURE du magasin Android (#18742), patron de
 * `SleepRoster` (#18740). Valeur immuable : le magasin la remplace, il ne la mute pas.
 *
 * - `motion:updated` REMPLACE l'état tenu ; `motion:cleared` l'efface ;
 * - le rattrapage (`GET /relations/motion`) fait foi, SAUF pour les personnes qu'un événement a touchées APRÈS le départ
 *   de la requête ([mark], [touched]) ;
 * - un état expiré ne se lit plus ([stateOf]).
 */
public data class MotionRoster(
    val byUser: Map<String, MotionState> = emptyMap(),
    val mark: Long = 0L,
    val touched: Map<String, Long> = emptyMap(),
) {
    public fun stateOf(userId: String?, nowMillis: Long): MotionState? =
        userId?.let(byUser::get)?.takeIf { it.isLiveAt(nowMillis) }

    public fun apply(event: MotionEvent): MotionRoster = when (event) {
        is MotionEvent.Updated -> touch(event.userId, byUser + (event.userId to event.state))
        is MotionEvent.Cleared -> touch(event.userId, byUser - event.userId)
    }

    /** Le rattrapage, parti quand le compteur valait [since] : il remplace tout, sauf qui a bougé depuis. */
    public fun reconcile(items: List<MotionState>, since: Long): MotionRoster {
        val movedSince = touched.filterValues { it > since }.keys
        val served = items.filterNot { it.userId in movedSince }.associateBy { it.userId }
        val kept = byUser.filterKeys { it in movedSince }
        return copy(byUser = served + kept, touched = touched.filterValues { it > since })
    }

    private fun touch(userId: String, next: Map<String, MotionState>): MotionRoster =
        copy(byUser = next, mark = mark + 1, touched = touched + (userId to mark + 1))
}

/** La forme rangée d'un état servi : ce que [served] relit à l'identique. */
@Serializable
public data class MotionStoredState(val userId: String, val mode: String, val since: String, val expiresAt: String) {
    public fun served(): MotionState? = MotionStateWire(userId, mode, since, expiresAt).served()
}

/** Le dernier roster servi, rangé sur l'appareil PAR COMPTE : l'état se peint dès le démarrage à froid, sauf s'il a expiré. */
@Serializable
public data class MotionRosterSnapshot(val viewerId: String, val items: List<MotionStoredState> = emptyList()) {
    public fun restore(viewerId: String?, nowMillis: Long): MotionRoster {
        if (viewerId == null || viewerId != this.viewerId) return MotionRoster()
        val live = items.mapNotNull { it.served() }.filter { it.isLiveAt(nowMillis) && it.userId != viewerId }
        return MotionRoster(byUser = live.associateBy { it.userId })
    }

    public companion object {
        public fun of(viewerId: String, roster: MotionRoster): MotionRosterSnapshot =
            MotionRosterSnapshot(viewerId, roster.byUser.values.map { it.stored() })
    }
}

private fun Long.iso(): String = Instant.ofEpochMilli(this).toString()

public fun MotionState.stored(): MotionStoredState = MotionStoredState(userId, mode.wire, sinceMillis.iso(), expiresAtMillis.iso())
