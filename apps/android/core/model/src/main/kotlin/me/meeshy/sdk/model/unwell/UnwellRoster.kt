package me.meeshy.sdk.model.unwell

import java.time.Instant
import kotlinx.serialization.Serializable

/**
 * Les malaises qu'on me sert, par personne — la réduction PURE du magasin Android (#18749). Valeur immuable, même forme
 * que `FallRoster` (#18748) : un état n'est lu que tant que son `expiresAt` n'est pas passé (l'expiration est silencieuse
 * côté serveur, c'est le client qui la respecte).
 *
 * - `unwell:declared` pose l'état ; un état plus ANCIEN que celui tenu est ignoré (rejeu) ;
 * - `unwell:cleared` l'efface ;
 * - le rattrapage (`GET /relations/unwell`) fait foi, SAUF pour qui un événement a touché APRÈS le départ de la requête.
 */
public data class UnwellRoster(
    val byUser: Map<String, UnwellState> = emptyMap(),
    val mark: Long = 0L,
    val touched: Map<String, Long> = emptyMap(),
) {
    public fun stateOf(userId: String?, nowMillis: Long): UnwellState? =
        userId?.let(byUser::get)?.takeIf { it.isLive(nowMillis) }

    public fun apply(event: UnwellEvent): UnwellRoster = when (event) {
        is UnwellEvent.Declared -> receive(event.state)
        is UnwellEvent.Cleared -> clear(event.userId)
    }

    public fun receive(state: UnwellState): UnwellRoster {
        val held = byUser[state.userId]
        if (held != null && held.sinceMillis > state.sinceMillis) return this
        return copy(byUser = byUser + (state.userId to state), mark = mark + 1, touched = touched + (state.userId to mark + 1))
    }

    public fun clear(userId: String): UnwellRoster =
        copy(byUser = byUser - userId, mark = mark + 1, touched = touched + (userId to mark + 1))

    /** Sans ce dont l'expiration est passée à [nowMillis] — le même roster quand rien n'a expiré. */
    public fun pruned(nowMillis: Long): UnwellRoster {
        val live = byUser.filterValues { it.isLive(nowMillis) }
        return if (live.size == byUser.size) this else copy(byUser = live)
    }

    /** L'expiration la plus proche : l'instant où le magasin s'élague de lui-même ; `null` sans état. */
    public fun nextExpiryMillis(): Long? = byUser.values.minOfOrNull { it.expiresAtMillis }

    /** Le rattrapage, parti quand le compteur valait [since] : il remplace tout, sauf qui a bougé depuis. */
    public fun reconcile(items: List<UnwellState>, since: Long): UnwellRoster {
        val movedSince = touched.filterValues { it > since }.keys
        val served = items.filterNot { it.userId in movedSince }.associateBy { it.userId }
        val kept = byUser.filterKeys { it in movedSince }
        return copy(byUser = served + kept, touched = touched.filterValues { it > since })
    }
}

private fun Long.iso(): String = Instant.ofEpochMilli(this).toString()

/** La forme rangée d'un état servi : l'heure du début et de la fin, rien d'autre (aucun historique des malaises). */
@Serializable
public data class UnwellStoredState(val userId: String, val since: String, val expiresAt: String) {
    public fun served(): UnwellState? = UnwellStateWire(userId, since, expiresAt).served()
}

/**
 * Le dernier roster servi, rangé sur l'appareil PAR COMPTE : l'état se peint dès le démarrage à froid. Un état dont
 * l'expiration est passée ne s'écrit pas et ne se repeint pas ; un autre compte ne relit rien.
 */
@Serializable
public data class UnwellRosterSnapshot(val viewerId: String, val items: List<UnwellStoredState> = emptyList()) {
    public fun restore(viewerId: String?, nowMillis: Long): UnwellRoster {
        if (viewerId == null || viewerId != this.viewerId) return UnwellRoster()
        val live = items.mapNotNull { it.served() }.filter { it.isLive(nowMillis) }
        return UnwellRoster(byUser = live.associateBy { it.userId })
    }

    public companion object {
        public fun of(viewerId: String, roster: UnwellRoster, nowMillis: Long): UnwellRosterSnapshot =
            UnwellRosterSnapshot(
                viewerId,
                roster.pruned(nowMillis).byUser.values.map { UnwellStoredState(it.userId, it.sinceMillis.iso(), it.expiresAtMillis.iso()) },
            )
    }
}

/** Mon propre état, rangé par compte pour que « Ça va mieux » reste à sa place après un redémarrage. */
@Serializable
public data class OwnUnwellSnapshot(val viewerId: String, val sinceMillis: Long, val expiresAtMillis: Long) {
    public constructor(viewerId: String, own: OwnUnwell) : this(viewerId, own.sinceMillis, own.expiresAtMillis)

    public fun restore(viewerId: String?, nowMillis: Long): OwnUnwell? =
        OwnUnwell(sinceMillis, expiresAtMillis).takeIf { viewerId != null && viewerId == this.viewerId && it.isLive(nowMillis) }
}
