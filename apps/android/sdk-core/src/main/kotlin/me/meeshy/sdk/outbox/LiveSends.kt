package me.meeshy.sdk.outbox

import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope

/**
 * Ce que ce processus envoie en ce moment : les lignes qu'une passe tient, celles qu'une requête emmène avec la sienne (#26656),
 * et les requêtes qu'un retrait peut couper (#26580). En mémoire seulement : la mort du processus ne laisse rien à rendre.
 */
internal class LiveSends {
    /** [alongside] : la requête d'une AUTRE ligne qui emmène celle-ci, finie quand elle la rend ; `null` : la ligne s'envoie elle-même. */
    private class Hold(val alongside: Job? = null)

    private val held = ConcurrentHashMap<String, Hold>()
    private val requests = ConcurrentHashMap<String, Job>()

    val cmids: List<String> get() = held.keys.toList()

    /**
     * [pass] tient [cmid] ; `null` quand une autre passe l'envoie déjà. Une ligne EMMENÉE par une autre requête s'attend : son sort
     * n'est connu qu'à la fin de celle-ci, et la passe le règle alors, au lieu de l'envoyer une seconde fois ou de l'oublier.
     */
    suspend fun <T : Any> hold(cmid: String, pass: suspend () -> T): T? {
        val mine = Hold()
        while (true) {
            val other = held.putIfAbsent(cmid, mine) ?: break
            val leaving = other.alongside ?: return null
            leaving.join()
        }
        try {
            return pass()
        } finally {
            held.remove(cmid, mine)
        }
    }

    /** [pass] emmène celles de [cmids] qu'aucune passe ne tient, et les rend toutes à sa fin : réussie, en échec ou annulée. */
    suspend fun <T> holdAlong(cmids: List<String>, pass: suspend (taken: List<String>) -> T): T {
        val leaving = Job()
        val mine = Hold(leaving)
        val taken = cmids.filter { held.putIfAbsent(it, mine) == null }
        try {
            return pass(taken)
        } finally {
            taken.forEach { held.remove(it, mine) }
            leaving.complete()
        }
    }

    /** Exécute [work], la requête de [cmid] ; `null` quand [cut] l'a arrêtée. */
    suspend fun <T : Any> request(cmid: String, work: suspend () -> T?): T? = coroutineScope {
        val request = async(start = CoroutineStart.LAZY) { work() }
        requests[cmid] = request
        try {
            request.await()
        } catch (cut: RequestCut) {
            null
        } finally {
            requests.remove(cmid, request)
        }
    }

    fun cut(cmid: String) {
        requests[cmid]?.cancel(RequestCut())
    }

    private class RequestCut : CancellationException("The piece was removed while it was leaving")
}
