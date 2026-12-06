package me.meeshy.sdk.model.dailyactivity

import java.time.Instant
import kotlinx.serialization.Serializable

/**
 * Les pas du jour qu'on me sert, par personne — la réduction PURE du magasin Android (#18750), même forme que
 * `UnwellRoster` (#18749). Un état n'est lu que tant que le jour de l'émetteur dure ([DailyActivityState.isLive]).
 *
 * - `activity:updated` REMPLACE l'état ; un rejeu (jour antérieur, changement plus ancien) est ignoré ;
 * - `activity:cleared` l'efface ;
 * - le rattrapage (`GET /relations/activity`) fait foi, SAUF pour qui un événement a touché APRÈS le départ de la requête.
 */
public data class DailyActivityRoster(
    val byUser: Map<String, DailyActivityState> = emptyMap(),
    val mark: Long = 0L,
    val touched: Map<String, Long> = emptyMap(),
) {
    public fun stateOf(userId: String?, nowMillis: Long): DailyActivityState? =
        userId?.let(byUser::get)?.takeIf { it.isLive(nowMillis) }

    public fun apply(event: DailyActivityEvent): DailyActivityRoster = when (event) {
        is DailyActivityEvent.Updated -> receive(event.state)
        is DailyActivityEvent.Cleared -> clear(event.userId)
    }

    public fun receive(state: DailyActivityState): DailyActivityRoster {
        if (!state.supersedes(byUser[state.userId])) return this
        return copy(byUser = byUser + (state.userId to state), mark = mark + 1, touched = touched + (state.userId to mark + 1))
    }

    public fun clear(userId: String): DailyActivityRoster =
        copy(byUser = byUser - userId, mark = mark + 1, touched = touched + (userId to mark + 1))

    /** Sans ce qui n'est plus montrable à [nowMillis] — le même roster quand rien n'a changé. */
    public fun pruned(nowMillis: Long): DailyActivityRoster {
        val live = byUser.filterValues { it.isLive(nowMillis) }
        return if (live.size == byUser.size) this else copy(byUser = live)
    }

    /** L'instant où le magasin s'élague de lui-même ; `null` sans état. */
    public fun nextExpiryMillis(): Long? = byUser.values.minOfOrNull { it.visibleUntilMillis }

    /** Le rattrapage, parti quand le compteur valait [since] : il remplace tout, sauf qui a bougé depuis. */
    public fun reconcile(items: List<DailyActivityState>, since: Long): DailyActivityRoster {
        val movedSince = touched.filterValues { it > since }.keys
        val served = items.filterNot { it.userId in movedSince }.associateBy { it.userId }
        val kept = byUser.filterKeys { it in movedSince }
        return copy(byUser = served + kept, touched = touched.filterValues { it > since })
    }
}

private fun Long.iso(): String = Instant.ofEpochMilli(this).toString()

/** La forme rangée d'un état servi : le jour, les valeurs arrondies, les deux heures — aucun historique. */
@Serializable
public data class DailyActivityStoredState(
    val userId: String,
    val day: String,
    val steps: Int,
    val distanceMeters: Int? = null,
    val updatedAt: String,
    val expiresAt: String,
) {
    public fun served(): DailyActivityState? = DailyActivityStateWire(userId, day, steps, distanceMeters, updatedAt, expiresAt).served()
}

/**
 * Le dernier roster servi, rangé sur l'appareil PAR COMPTE : l'état se peint dès le démarrage à froid. Un état dont le
 * jour est fini ne s'écrit pas et ne se repeint pas ; un autre compte ne relit rien.
 */
@Serializable
public data class DailyActivityRosterSnapshot(val viewerId: String, val items: List<DailyActivityStoredState> = emptyList()) {
    public fun restore(viewerId: String?, nowMillis: Long): DailyActivityRoster {
        if (viewerId == null || viewerId != this.viewerId) return DailyActivityRoster()
        val live = items.mapNotNull { it.served() }.filter { it.isLive(nowMillis) }
        return DailyActivityRoster(byUser = live.associateBy { it.userId })
    }

    public companion object {
        public fun of(viewerId: String, roster: DailyActivityRoster, nowMillis: Long): DailyActivityRosterSnapshot =
            DailyActivityRosterSnapshot(
                viewerId,
                roster.pruned(nowMillis).byUser.values.map {
                    DailyActivityStoredState(it.userId, it.day, it.steps, it.distanceMeters, it.updatedAtMillis.iso(), it.expiresAtMillis.iso())
                },
            )
    }
}
