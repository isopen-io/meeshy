package me.meeshy.sdk.model.sleep

import java.time.Instant
import kotlinx.serialization.Serializable

/**
 * Les états de sommeil qu'on me sert, par personne — la réduction PURE du magasin Android (#18740), patron de
 * `PhoneCallRoster` (#18753). Valeur immuable : le magasin la remplace, il ne la mute pas.
 *
 * - `sleep:updated` REMPLACE l'état tenu ; `sleep:cleared` l'efface ;
 * - le rattrapage (`GET /relations/sleep`) fait foi, SAUF pour les personnes qu'un événement a touchées APRÈS le départ
 *   de la requête ([mark], [touched]) : un rattrapage parti avant un `sleep:cleared` ne ressuscite rien ;
 * - un état expiré ne se lit plus ([stateOf]).
 */
public data class SleepRoster(
    val byUser: Map<String, SleepState> = emptyMap(),
    val mark: Long = 0L,
    val touched: Map<String, Long> = emptyMap(),
) {
    public fun stateOf(userId: String?, nowMillis: Long): SleepState? =
        userId?.let(byUser::get)?.takeIf { it.isLiveAt(nowMillis) }

    public fun apply(event: SleepEvent): SleepRoster = when (event) {
        is SleepEvent.Updated -> touch(event.userId, byUser + (event.userId to event.state))
        is SleepEvent.Cleared -> touch(event.userId, byUser - event.userId)
    }

    /** Le rattrapage, parti quand le compteur valait [since] : il remplace tout, sauf qui a bougé depuis. */
    public fun reconcile(items: List<SleepState>, since: Long): SleepRoster {
        val movedSince = touched.filterValues { it > since }.keys
        val served = items.filterNot { it.userId in movedSince }.associateBy { it.userId }
        val kept = byUser.filterKeys { it in movedSince }
        return copy(byUser = served + kept, touched = touched.filterValues { it > since })
    }

    private fun touch(userId: String, next: Map<String, SleepState>): SleepRoster =
        copy(byUser = next, mark = mark + 1, touched = touched + (userId to mark + 1))
}

/** La forme rangée d'un état servi : ce que [served] relit à l'identique. */
@Serializable
public data class SleepStoredState(
    val userId: String,
    val state: String,
    val since: String,
    val source: String,
    val expiresAt: String,
) {
    public fun served(): SleepState? = SleepStateWire(userId, state, since, source, expiresAt).served()
}

/** Le dernier roster servi, rangé sur l'appareil PAR COMPTE : l'état se peint dès le démarrage à froid, sauf s'il a expiré. */
@Serializable
public data class SleepRosterSnapshot(
    val viewerId: String,
    val items: List<SleepStoredState> = emptyList(),
) {
    public fun restore(viewerId: String?, nowMillis: Long): SleepRoster {
        if (viewerId == null || viewerId != this.viewerId) return SleepRoster()
        val live = items.mapNotNull { it.served() }.filter { it.isLiveAt(nowMillis) && it.userId != viewerId }
        return SleepRoster(byUser = live.associateBy { it.userId })
    }

    public companion object {
        public fun of(viewerId: String, roster: SleepRoster): SleepRosterSnapshot =
            SleepRosterSnapshot(viewerId, roster.byUser.values.map { it.stored() })
    }
}

private fun Long.iso(): String = Instant.ofEpochMilli(this).toString()

public fun SleepState.stored(): SleepStoredState = SleepStoredState(userId, state.wire, sinceMillis.iso(), source.wire, expiresAtMillis.iso())
