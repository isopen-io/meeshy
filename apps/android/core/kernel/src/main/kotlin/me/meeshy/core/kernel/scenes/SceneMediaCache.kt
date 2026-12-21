package me.meeshy.core.kernel.scenes

/** Une relecture réussie : son heure, et les curseurs des genres qui ont encore une page. */
public data class SceneReading(val at: Long, val cursors: Map<SceneKind, String>)

/**
 * Les médias de mes scènes déjà servis, par compte et par genres (miroir de `SceneMediaCache` d'iOS, #22448) :
 * revenir sur une puce sert ce qu'on a déjà vu, sans squelette, pendant que la relecture passe. Un autre compte ne
 * lit jamais la liste du précédent ; sans compte, rien ne se sert ni ne se garde. La mémoire seulement : la liste
 * ne survit pas au processus, et [purge] l'efface à la déconnexion.
 */
public class SceneMediaCache {
    private val entries = HashMap<String, List<SceneMedia>>()
    private val readings = HashMap<String, SceneReading>()

    @Synchronized
    public fun items(kinds: List<SceneKind>, owner: String?): List<SceneMedia>? = key(kinds, owner)?.let(entries::get)

    @Synchronized
    public fun store(items: List<SceneMedia>, kinds: List<SceneKind>, owner: String?) {
        key(kinds, owner)?.let { entries[it] = items }
    }

    /** Une relecture réussie, ses curseurs compris : une source remontée dans la fenêtre de fraîcheur la reprend. */
    @Synchronized
    public fun markRefreshed(kinds: List<SceneKind>, owner: String?, at: Long, cursors: Map<SceneKind, String>) {
        key(kinds, owner)?.let { readings[it] = SceneReading(at, cursors) }
    }

    /** Les curseurs après une page suivante : la relecture garde son heure. */
    @Synchronized
    public fun noteCursors(cursors: Map<SceneKind, String>, kinds: List<SceneKind>, owner: String?) {
        val key = key(kinds, owner) ?: return
        val reading = readings[key] ?: return
        readings[key] = reading.copy(cursors = cursors)
    }

    /** La relecture encore fraîche de cette liste, `null` s'il faut relire. */
    @Synchronized
    public fun freshReading(kinds: List<SceneKind>, owner: String?, now: Long): SceneReading? =
        key(kinds, owner)?.let(readings::get)?.takeIf { SceneFreshness.isFresh(it.at, now) }

    /** À la déconnexion : la mémoire oublie les scènes du compte sortant. */
    @Synchronized
    public fun purge() {
        entries.clear()
        readings.clear()
    }

    private fun key(kinds: List<SceneKind>, owner: String?): String? =
        owner?.takeIf { it.isNotEmpty() }?.let { "$it|" + kinds.joinToString(",") { kind -> kind.wire } }
}
