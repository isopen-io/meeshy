package me.meeshy.sdk.model.chat

/**
 * Seul le DERNIER message arrivé en temps réel s'anime à son entrée dans le fil — miroir d'iOS
 * `MessageArrivalMotion` et du web `arrival-motion.ts` (#11223, #25181). La cause se lit sur la pose
 * elle-même : le socket, la reprise et l'envoi local écrivent tous dans la même fenêtre.
 *
 * - [Cause.FirstRender] : aucune rangée en commun avec la pose précédente, c'est l'ouverture du fil ;
 * - [Cause.Pagination] : le plus récent des nouveaux n'est pas en tête, une page ancienne s'est ajoutée ;
 * - [Cause.CatchUp] : il date de plus de [FRESHNESS_WINDOW_MILLIS] ou n'a pas de date, la reconnexion rattrape ;
 * - [Cause.Realtime] : tout le reste, un message du pair ou mon propre envoi. Une horloge d'appareil en
 *   retard sur le serveur (date future) reste du temps réel.
 */
public object MessageArrivalMotion {

    public enum class Cause { FirstRender, Realtime, Pagination, CatchUp }

    public const val FRESHNESS_WINDOW_MILLIS: Long = 30_000L

    public fun <K> cause(
        previous: Set<K>,
        newestFirst: List<K>,
        createdAtMillis: (K) -> Long?,
        nowMillis: Long,
    ): Cause? {
        val newestNew = newestFirst.firstOrNull { it !in previous } ?: return null
        if (newestFirst.none { it in previous }) return Cause.FirstRender
        if (newestNew != newestFirst.first()) return Cause.Pagination
        val createdAt = createdAtMillis(newestNew) ?: return Cause.CatchUp
        if (nowMillis - createdAt > FRESHNESS_WINDOW_MILLIS) return Cause.CatchUp
        return Cause.Realtime
    }

    /** La clé du SEUL message à animer, ou `null`. */
    public fun <K> arrival(
        previous: Set<K>,
        newestFirst: List<K>,
        createdAtMillis: (K) -> Long?,
        nowMillis: Long,
    ): K? = newestFirst.firstOrNull()
        ?.takeIf { cause(previous, newestFirst, createdAtMillis, nowMillis) == Cause.Realtime }
}
