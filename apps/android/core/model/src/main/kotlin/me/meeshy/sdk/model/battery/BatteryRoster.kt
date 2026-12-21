package me.meeshy.sdk.model.battery

/**
 * Les états de batterie qu'on me sert, par personne — la réduction PURE du magasin Android (#14147). Valeur immuable :
 * le magasin la remplace, il ne la mute pas.
 *
 * - `battery:changed` pose l'état de la personne ; un état plus ANCIEN que celui qu'on tient est ignoré (rejeu, ordre
 *   d'arrivée) ;
 * - `battery:cleared` l'efface — l'icône disparaît ;
 * - le rattrapage (`GET /relations/battery`) fait foi, SAUF pour les personnes qu'un événement a touchées APRÈS le
 *   départ de la requête : [mark] date ce départ, [touched] retient qui a bougé depuis. Sans cela, un rattrapage parti
 *   avant un `battery:cleared` ressusciterait l'icône.
 * - un niveau RÉPONDU à « Tu as la charge ? » ([answered]) vit HORS du fil des épisodes : il reste sur l'avatar jusqu'à
 *   ce qu'un état plus frais de la même personne arrive, ou [ANSWERED_LIFETIME_MILLIS] après sa mesure ([expire]). Un
 *   rattrapage, qui ne parle que des épisodes, ne l'efface pas ; un `battery:cleared` si — la passerelle l'émet aussi
 *   quand le lien ne me sert plus cette batterie, sans distinguer les deux (même loi sur les trois clients).
 */
public data class BatteryRoster(
    val byUser: Map<String, BatteryState> = emptyMap(),
    val mark: Long = 0L,
    val touched: Map<String, Long> = emptyMap(),
    val answered: Map<String, BatteryState> = emptyMap(),
) {
    /** L'état à peindre : le plus frais entre l'épisode servi et le niveau répondu. */
    public fun stateOf(userId: String?): BatteryState? {
        if (userId == null) return null
        val episode = byUser[userId]
        val reply = answered[userId] ?: return episode
        if (episode == null) return reply
        return if (episode.measuredAtMillis >= reply.measuredAtMillis) episode else reply
    }

    /** Pose un niveau répondu ; un niveau plus ancien que ce qu'on tient déjà pour cette personne est ignoré. */
    public fun answer(state: BatteryState): BatteryRoster {
        val held = stateOf(state.userId)
        if (held != null && held.measuredAtMillis > state.measuredAtMillis) return this
        return copy(answered = answered + (state.userId to state))
    }

    /** Retire les niveaux répondus mesurés il y a [ANSWERED_LIFETIME_MILLIS] ou plus. */
    public fun expire(nowMillis: Long): BatteryRoster {
        val alive = answered.filterValues { nowMillis - it.measuredAtMillis < ANSWERED_LIFETIME_MILLIS }
        return if (alive.size == answered.size) this else copy(answered = alive)
    }

    /** L'instant où le prochain niveau répondu expire ; `null` s'il n'y en a aucun. */
    public fun nextAnswerExpiryMillis(): Long? =
        answered.values.minOfOrNull { it.measuredAtMillis + ANSWERED_LIFETIME_MILLIS }

    private fun supersedingAnswers(states: Collection<BatteryState>): Map<String, BatteryState> =
        answered.filterNot { (userId, reply) ->
            states.any { it.userId == userId && it.measuredAtMillis >= reply.measuredAtMillis }
        }

    public fun apply(event: BatteryEvent): BatteryRoster = when (event) {
        is BatteryEvent.Changed -> receive(event.state)
        is BatteryEvent.Cleared -> clear(event.userId)
    }

    public fun receive(state: BatteryState): BatteryRoster {
        val held = byUser[state.userId]
        if (held != null && held.measuredAtMillis > state.measuredAtMillis) return copy(answered = supersedingAnswers(listOf(state)))
        return copy(
            byUser = byUser + (state.userId to state),
            mark = mark + 1,
            touched = touched + (state.userId to mark + 1),
            answered = supersedingAnswers(listOf(state)),
        )
    }

    public fun clear(userId: String): BatteryRoster =
        copy(byUser = byUser - userId, mark = mark + 1, touched = touched + (userId to mark + 1), answered = answered - userId)

    /**
     * Le rattrapage, parti quand le compteur valait [since] : il remplace tout, sauf les personnes qu'un événement a
     * touchées depuis — leur état vivant (posé ou effacé) l'emporte.
     */
    public fun reconcile(items: List<BatteryState>, since: Long): BatteryRoster {
        val movedSince = touched.filterValues { it > since }.keys
        val served = items.filterNot { it.userId in movedSince }.associateBy { it.userId }
        val kept = byUser.filterKeys { it in movedSince }
        return copy(
            byUser = served + kept,
            touched = touched.filterValues { it > since },
            answered = supersedingAnswers(served.values),
        )
    }

    public companion object {
        /** Un niveau répondu reste affiché 30 minutes après sa mesure, au plus. */
        public const val ANSWERED_LIFETIME_MILLIS: Long = 30L * 60L * 1000L
    }
}
