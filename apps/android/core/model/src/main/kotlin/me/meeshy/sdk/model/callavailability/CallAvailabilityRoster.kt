package me.meeshy.sdk.model.callavailability

import java.time.Instant
import kotlinx.serialization.Serializable

/**
 * Les statuts « dispo pour un appel » qu'on me sert, par personne — la réduction PURE du magasin Android (#18743). Même
 * forme que `UnwellRoster` (#18749) : un statut n'est lu que tant que son `until` n'est pas passé (l'expiration est
 * silencieuse côté serveur, c'est le client qui la respecte).
 *
 * - `call-availability:updated` pose le statut, ou REMPLACE sa fin (même début) ; un statut plus ANCIEN que celui tenu est
 *   ignoré (rejeu) ;
 * - `call-availability:cleared` l'efface ;
 * - le rattrapage (`GET /relations/call-availability`) fait foi, SAUF pour qui un événement a touché APRÈS son départ.
 */
public data class CallAvailabilityRoster(
    val byUser: Map<String, CallAvailabilityState> = emptyMap(),
    val mark: Long = 0L,
    val touched: Map<String, Long> = emptyMap(),
) {
    public fun stateOf(userId: String?, nowMillis: Long): CallAvailabilityState? =
        userId?.let(byUser::get)?.takeIf { it.isLive(nowMillis) }

    public fun apply(event: CallAvailabilityEvent): CallAvailabilityRoster = when (event) {
        is CallAvailabilityEvent.Updated -> receive(event.state)
        is CallAvailabilityEvent.Cleared -> clear(event.userId)
    }

    public fun receive(state: CallAvailabilityState): CallAvailabilityRoster {
        val held = byUser[state.userId]
        if (held != null && held.sinceMillis > state.sinceMillis) return this
        return copy(byUser = byUser + (state.userId to state), mark = mark + 1, touched = touched + (state.userId to mark + 1))
    }

    public fun clear(userId: String): CallAvailabilityRoster =
        copy(byUser = byUser - userId, mark = mark + 1, touched = touched + (userId to mark + 1))

    /** Sans ce dont la fin est passée à [nowMillis] — le même roster quand rien n'a fini. */
    public fun pruned(nowMillis: Long): CallAvailabilityRoster {
        val live = byUser.filterValues { it.isLive(nowMillis) }
        return if (live.size == byUser.size) this else copy(byUser = live)
    }

    /** La fin la plus proche : l'instant où le magasin s'élague de lui-même ; `null` sans statut. */
    public fun nextExpiryMillis(): Long? = byUser.values.minOfOrNull { it.untilMillis }

    /** Le rattrapage, parti quand le compteur valait [since] : il remplace tout, sauf qui a bougé depuis. */
    public fun reconcile(items: List<CallAvailabilityState>, since: Long): CallAvailabilityRoster {
        val movedSince = touched.filterValues { it > since }.keys
        val served = items.filterNot { it.userId in movedSince }.associateBy { it.userId }
        val kept = byUser.filterKeys { it in movedSince }
        return copy(byUser = served + kept, touched = touched.filterValues { it > since })
    }
}

private fun Long.iso(): String = Instant.ofEpochMilli(this).toString()

/** La forme rangée d'un statut servi : son début et sa fin, rien d'autre (aucun historique). */
@Serializable
public data class CallAvailabilityStoredState(val userId: String, val since: String, val until: String) {
    public fun served(): CallAvailabilityState? = CallAvailabilityStateWire(userId, since, until).served()
}

/**
 * Le dernier roster servi, rangé sur l'appareil PAR COMPTE : le statut se peint dès le démarrage à froid. Un statut fini ne
 * s'écrit pas et ne se repeint pas ; un autre compte ne relit rien.
 */
@Serializable
public data class CallAvailabilityRosterSnapshot(val viewerId: String, val items: List<CallAvailabilityStoredState> = emptyList()) {
    public fun restore(viewerId: String?, nowMillis: Long): CallAvailabilityRoster {
        if (viewerId == null || viewerId != this.viewerId) return CallAvailabilityRoster()
        val live = items.mapNotNull { it.served() }.filter { it.isLive(nowMillis) }
        return CallAvailabilityRoster(byUser = live.associateBy { it.userId })
    }

    public companion object {
        public fun of(viewerId: String, roster: CallAvailabilityRoster, nowMillis: Long): CallAvailabilityRosterSnapshot =
            CallAvailabilityRosterSnapshot(
                viewerId,
                roster.pruned(nowMillis).byUser.values.map { CallAvailabilityStoredState(it.userId, it.sinceMillis.iso(), it.untilMillis.iso()) },
            )
    }
}

/** MON statut, rangé par compte pour que « Plus dispo » reste à sa place après un redémarrage. */
@Serializable
public data class OwnCallAvailabilitySnapshot(val viewerId: String, val sinceMillis: Long, val untilMillis: Long) {
    public constructor(viewerId: String, own: OwnCallAvailability) : this(viewerId, own.sinceMillis, own.untilMillis)

    public fun restore(viewerId: String?, nowMillis: Long): OwnCallAvailability? =
        OwnCallAvailability(sinceMillis, untilMillis).takeIf { viewerId != null && viewerId == this.viewerId && it.isLive(nowMillis) }
}
