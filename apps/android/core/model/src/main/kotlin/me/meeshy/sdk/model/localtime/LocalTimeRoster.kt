package me.meeshy.sdk.model.localtime

import kotlinx.serialization.Serializable

/**
 * Les fuseaux qu'on me sert, par personne — la réduction PURE du magasin Android (#18739). Valeur immuable : le magasin
 * la remplace, il ne la mute pas. Patron de `PhoneCallRoster` (#18753) :
 *
 * - `local-time:updated` REMPLACE ou ajoute l'entrée ; `local-time:cleared` la retire ;
 * - le rattrapage (`GET /relations/local-times`) fait foi, SAUF pour les personnes qu'un événement a touchées APRÈS le
 *   départ de la requête ([mark], [touched]) : un rattrapage parti avant un `cleared` ne ressuscite rien.
 */
public data class LocalTimeRoster(
    val byUser: Map<String, String> = emptyMap(),
    val mark: Long = 0L,
    val touched: Map<String, Long> = emptyMap(),
) {
    public fun timeZoneOf(userId: String?): String? = userId?.let(byUser::get)

    public fun apply(event: LocalTimeEvent): LocalTimeRoster = when (event) {
        is LocalTimeEvent.Updated -> touch(event.userId, byUser + (event.userId to event.state.timeZone))
        is LocalTimeEvent.Cleared -> touch(event.userId, byUser - event.userId)
    }

    /** Le rattrapage, parti quand le compteur valait [since] : il remplace tout, sauf qui a bougé depuis. */
    public fun reconcile(items: List<LocalTimeState>, since: Long): LocalTimeRoster {
        val movedSince = touched.filterValues { it > since }.keys
        val served = items.filterNot { it.userId in movedSince }.associate { it.userId to it.timeZone }
        val kept = byUser.filterKeys { it in movedSince }
        return copy(byUser = served + kept, touched = touched.filterValues { it > since })
    }

    private fun touch(userId: String, next: Map<String, String>): LocalTimeRoster =
        copy(byUser = next, mark = mark + 1, touched = touched + (userId to mark + 1))
}

@Serializable
public data class LocalTimeStoredState(val userId: String, val timeZone: String)

/** Le dernier roster servi, rangé sur l'appareil PAR COMPTE : l'heure se peint dès le démarrage à froid. */
@Serializable
public data class LocalTimeRosterSnapshot(
    val viewerId: String,
    val items: List<LocalTimeStoredState> = emptyList(),
) {
    public fun restore(viewerId: String?): LocalTimeRoster {
        if (viewerId == null || viewerId != this.viewerId) return LocalTimeRoster()
        val served = items.mapNotNull { LocalTimeStateWire(it.userId, it.timeZone).served() }
        return LocalTimeRoster(byUser = served.associate { it.userId to it.timeZone })
    }

    public companion object {
        public fun of(viewerId: String, roster: LocalTimeRoster): LocalTimeRosterSnapshot =
            LocalTimeRosterSnapshot(viewerId, roster.byUser.map { (userId, zone) -> LocalTimeStoredState(userId, zone) })
    }
}

/**
 * Quand MON appareil rapporte son fuseau (#18739) : connecté, pour un fuseau lisible, et seulement s'il diffère du
 * dernier envoi RÉUSSI — un envoi refusé se retente au rapport suivant. Le partage coupé n'arrête pas le rapport : la
 * passerelle ne sert plus le fuseau, et le rouvrir le renvoie tel quel (comme iOS et le web).
 */
public object LocalTimeReportPolicy {
    public fun shouldReport(lastAccepted: String?, current: String?, signedIn: Boolean): Boolean =
        signedIn && current != null && current != lastAccepted

    /** `ZoneId.systemDefault().id` sous sa forme canonique, ou `null` s'il ne dit rien (« GMT+09:00 », absent). */
    public fun deviceZone(raw: String?): String? = raw?.let(LocalTimeZones::canonical)
}
