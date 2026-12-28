package me.meeshy.core.kernel.service

/**
 * Les ouvertures du coffre vues de cette app (#22782). Une app tuée laisse sa session ouverte côté serveur, et le jeton,
 * gardé en mémoire seulement, est perdu : la première ouverture d'un COMPTE après un lancement le dit, et la passerelle
 * referme alors ces sessions. Les suivantes se taisent, car une app en tient plusieurs à la fois.
 */
public class KernelOpenings {
    private val lock = Any()
    private val opened = HashSet<String?>()
    private val pending = HashSet<String?>()

    /** Joue une ouverture de [account] en lui disant si elle est la première. */
    internal suspend fun <Grant> opening(account: String?, open: suspend (first: Boolean) -> Grant): Grant {
        val first = synchronized(lock) { account !in opened && pending.add(account) }
        var succeeded = false
        try {
            return open(first).also { succeeded = true }
        } finally {
            // Échouée, elle rend sa place, sauf si une autre a abouti entre-temps : la suivante couperait sa session.
            synchronized(lock) {
                if (succeeded) opened.add(account)
                if (first) pending.remove(account)
            }
        }
    }
}
