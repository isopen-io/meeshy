package me.meeshy.sdk.outbox

import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope

/** Ce que ce processus envoie en ce moment : les lignes qu'une passe tient, et les requêtes qu'un retrait peut couper (#26580). */
internal class LiveSends {
    private val held: MutableSet<String> = ConcurrentHashMap.newKeySet()
    private val requests = ConcurrentHashMap<String, Job>()

    val cmids: List<String> get() = held.toList()

    /** [pass] tient [cmid] ; `null` quand une autre passe la tient déjà. */
    suspend fun <T : Any> hold(cmid: String, pass: suspend () -> T): T? {
        if (!held.add(cmid)) return null
        try {
            return pass()
        } finally {
            held -= cmid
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
