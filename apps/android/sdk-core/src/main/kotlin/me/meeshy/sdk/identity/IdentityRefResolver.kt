package me.meeshy.sdk.identity

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import me.meeshy.sdk.model.identity.IdentityRef
import me.meeshy.sdk.model.identity.PersonIdentity
import me.meeshy.sdk.net.api.PersonIdentitiesApi

/**
 * Résout des personnes réduites (#23275, miroir d'`IdentityRefResolver` iOS) : ne demande que les identités inconnues ou
 * d'une autre version, par lots de [PersonIdentitiesApi.MAX_IDS_PER_REQUEST], une seule fois pour des demandes
 * concurrentes, et range ce qu'il apprend dans [store]. [fetch] rend `null` sur un échec (réseau, `429`/`503` du budget,
 * jamais rejoués) : le cache reste tel quel, la surface continue de dessiner ce qu'elle connaissait.
 *
 * Les requêtes tournent dans [scope] : un appelant annulé n'annule pas la requête qu'un autre attend.
 */
class IdentityRefResolver(
    private val fetch: suspend (List<String>) -> List<PersonIdentity>?,
    private val store: KnownPeopleStore,
    private val scope: CoroutineScope,
) {
    private val lock = Mutex()
    private val inFlight = mutableMapOf<String, Deferred<Boolean>>()

    /** `true` quand chaque lot demandé a répondu ; `false` dès qu'un lot a échoué. */
    suspend fun resolveAll(refs: List<IdentityRef>): Boolean {
        store.awaitRestored()
        val needed = store.idsNeedingIdentity(refs)
        if (needed.isEmpty()) return true
        val (started, joined) = lock.withLock {
            val joined = needed.mapNotNull { inFlight[it] }.distinct()
            val started = needed.filter { it !in inFlight }
                .chunked(PersonIdentitiesApi.MAX_IDS_PER_REQUEST)
                .map { batch -> batch to scope.async { fetchBatch(batch) } }
            started.forEach { (batch, request) -> batch.forEach { inFlight[it] = request } }
            started to joined
        }
        val answers = try {
            (started.map { it.second } + joined).awaitAll()
        } finally {
            lock.withLock { started.forEach { (batch, request) -> batch.forEach { if (inFlight[it] === request) inFlight.remove(it) } } }
        }
        return answers.all { it }
    }

    private suspend fun fetchBatch(ids: List<String>): Boolean {
        val people = try {
            fetch(ids)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            null
        } ?: return false
        store.remember(people.map { it.knownPerson })
        return true
    }
}
