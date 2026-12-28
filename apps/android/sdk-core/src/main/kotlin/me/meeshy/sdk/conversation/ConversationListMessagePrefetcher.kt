package me.meeshy.sdk.conversation

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.core.common.IoDispatcher
import me.meeshy.sdk.model.chat.HeldMessageWindow
import me.meeshy.sdk.model.chat.MessagePrefetchPlan
import me.meeshy.sdk.model.chat.PrefetchCandidate
import timber.log.Timber

/**
 * Une demande de passe : les lignes à servir, le compte qui la lance, et la question qu'elle
 * repose avant chaque requête et chaque écriture (garde de propriété du compte, #8651 iOS).
 */
class MessagePrefetchRequest(
    val candidates: List<PrefetchCandidate>,
    val ownerId: String,
    val stillOwner: () -> Boolean,
)

/**
 * La fenêtre récente d'un fil, lue comme son ouverture la lit et rangée là où il la peint, sous le compte COURANT. Lève sur
 * tout échec (réseau, enveloppe refusée) : la passe suivante retente.
 */
fun interface MessagePrefetchReader {
    suspend fun preload(conversationId: String)
}

/** Ce que la base locale, celle que le fil peint, détient déjà d'une conversation. */
fun interface MessagePrefetchStore {
    suspend fun heldWindow(conversationId: String, limit: Int): HeldMessageWindow
}

/**
 * **Le préchargement des messages des premières conversations de la liste** (miroir de
 * `ConversationListMessagePrefetcher.swift`, #10572) : ouvrir l'une d'elles ne doit jamais
 * attendre le réseau pour peindre ses derniers messages.
 *
 * Il ne relit qu'un fil dont le dernier message manque, ou jamais lu ([MessagePrefetchPlan.needsPrefetch]), et sa lecture
 * EST celle de l'ouverture (#26651) : dans la fenêtre de fraîcheur du fil, l'ouvrir ne redemande rien.
 *
 * Une passe à la fois : une demande qui arrive pendant une passe la suit, et la plus récente
 * remplace celle qui attendait. Au plus [MessagePrefetchPlan.MAX_CONCURRENT_FETCHES] requêtes
 * simultanées. Un échec n'entre pas au registre (compte + conversation -> dernier message
 * annoncé quand le fil a été lu, pour ne pas redemander sans fin un message que la page ne sert
 * pas) : il est retenté à la passe suivante. Rien ne part ni ne s'écrit dès que le compte
 * lanceur n'est plus actif ou que son identifiant est vide.
 *
 * Le Prisme du lecteur n'est pas « gravé » ici : la ligne Room porte la charge servie
 * (citations de réponses et traductions de ses langues comprises), et le fil descend le
 * Prisme à l'affichage — il n'existe pas de texte résolu à figer dans la table.
 */
@Singleton
class ConversationListMessagePrefetcher @Inject constructor(
    private val reader: MessagePrefetchReader,
    private val store: MessagePrefetchStore,
    @IoDispatcher dispatcher: CoroutineDispatcher,
) {
    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val lock = Any()
    private var inFlight: Job? = null
    private var pending: MessagePrefetchRequest? = null
    private val ledger = HashMap<String, String>()
    private var armedForNextReload = false

    fun schedule(request: MessagePrefetchRequest) {
        synchronized(lock) {
            if (inFlight != null) {
                pending = request
                return
            }
            run(request)
        }
    }

    /** La reconnexion rejoue la passe tout de suite PUIS au rechargement de liste qui suit. */
    fun armForNextReload() = synchronized(lock) { armedForNextReload = true }

    fun takeReloadArm(): Boolean = synchronized(lock) { armedForNextReload.also { armedForNextReload = false } }

    suspend fun waitUntilIdle() {
        while (true) {
            val job = synchronized(lock) { inFlight } ?: return
            job.join()
        }
    }

    private fun run(request: MessagePrefetchRequest) {
        val marks = HashMap(ledger)
        inFlight = scope.launch {
            val completed = try {
                pass(request, marks)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                Timber.w(failure, "prefetch pass failed")
                emptyMap<String, String>()
            }
            finish(completed)
        }
    }

    private fun finish(completed: Map<String, String>) = synchronized(lock) {
        ledger.putAll(completed)
        inFlight = null
        val next = pending ?: return@synchronized
        pending = null
        run(next)
    }

    private suspend fun pass(request: MessagePrefetchRequest, marks: Map<String, String>): Map<String, String> {
        val completed = HashMap<String, String>()
        if (request.ownerId.isEmpty()) return completed
        coroutineScope {
            val settling = launch { delay(MessagePrefetchPlan.LIVE_ARRIVAL_SETTLE_MILLIS) }
            for (batch in request.candidates.chunked(MessagePrefetchPlan.MAX_CONCURRENT_FETCHES)) {
                if (!request.stillOwner()) break
                val done = batch.map { candidate ->
                    async {
                        val key = MessagePrefetchPlan.ledgerKey(request.ownerId, candidate.conversationId)
                        prefetch(candidate, request, marks[key], settling)?.let { key to it }
                    }
                }.awaitAll()
                done.filterNotNull().forEach { (key, mark) -> completed[key] = mark }
            }
            settling.cancel()
        }
        return completed
    }

    /** Le dernier message annoncé quand le fil est lu, `null` sinon (sauté, échec, compte quitté). */
    private suspend fun prefetch(
        candidate: PrefetchCandidate,
        request: MessagePrefetchRequest,
        prefetchedMark: String?,
        settling: Job,
    ): String? {
        if (!request.stillOwner() || !lacksLatest(candidate, prefetchedMark, settling) || !request.stillOwner()) return null
        return try {
            reader.preload(candidate.conversationId)
            candidate.latestMark.takeIf { request.stillOwner() }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            Timber.w(failure, "prefetch failed for %s", candidate.conversationId)
            null
        }
    }

    /**
     * Un message reçu en direct change la ligne de la liste, donc demande une passe, AVANT que l'ingestion ne l'ait rangé
     * dans le fil. Un fil déjà lu à qui il ne manque que lui se relit donc dans Room une fois l'arrivée posée, et jamais
     * du serveur pour ce que le socket vient d'apporter (#26651). Une seule attente par passe ; un fil jamais lu part aussitôt.
     */
    private suspend fun lacksLatest(candidate: PrefetchCandidate, prefetchedMark: String?, settling: Job): Boolean {
        val held = store.heldWindow(candidate.conversationId, MessagePrefetchPlan.MINIMUM_HELD_WINDOW)
        if (!MessagePrefetchPlan.needsPrefetch(candidate, held, prefetchedMark)) return false
        if (!held.isWindowRead) return true
        settling.join()
        val settled = store.heldWindow(candidate.conversationId, MessagePrefetchPlan.MINIMUM_HELD_WINDOW)
        return MessagePrefetchPlan.needsPrefetch(candidate, settled, prefetchedMark)
    }
}
