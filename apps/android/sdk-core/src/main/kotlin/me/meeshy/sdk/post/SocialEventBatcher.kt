package me.meeshy.sdk.post

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.analytics.SocialEvent
import me.meeshy.sdk.model.analytics.SocialEventStamp
import me.meeshy.sdk.model.analytics.StampedSocialEvent
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult

/**
 * La file des événements de lecture (#26654) : ce qui s'y dépose part groupé par `POST /social/events`, à la fin d'une
 * fenêtre FIXE. Le premier dépôt l'arme, les suivants ne la repoussent pas ; un dépôt plus pressé la rapproche. Le lot
 * part plus tôt à [flushAt] événements neufs, et tout de suite par [flushNow].
 *
 * Chaque événement reçoit son enveloppe ([SocialEventStamp]) à son dépôt : un rejeu renvoie les MÊMES `eventId`, que la
 * passerelle déduplique. Un refus définitif (4xx hors 401/408/429, ou un succès illisible que le serveur a déjà compté)
 * n'est jamais remis en file (#12483). Le réseau, les 5xx, la limitation et l'expiration de session restent rejouables au
 * prochain envoi, sauf si le déposant a pris l'événement à sa charge (`onUndelivered`).
 *
 * Un événement ne part que sous le compte ([owner]) qui l'a produit.
 */
class SocialEventBatcher(
    private val deliver: suspend (List<StampedSocialEvent>) -> NetworkResult<*>,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
    private val windowMillis: Long = WINDOW_MILLIS,
    private val flushAt: Int = FLUSH_AT,
    private val owner: () -> String? = { null },
    private val nowMillis: () -> Long = System::currentTimeMillis,
) {
    private data class Held(
        val stamped: StampedSocialEvent,
        val owner: String?,
        val onUndelivered: (suspend (ApiError) -> Unit)?,
    )

    private val lock = Any()
    private var pending: List<Held> = emptyList()
    private var sinceFlush = 0
    private var timer: Job? = null
    private var armedMillis: Long? = null

    /**
     * Dépose [event], qui partira dans [withinMillis] au plus tard. [onUndelivered] : le déposant garde lui-même ce qui n'a
     * pas pu partir (file durable) et l'événement ne revient pas ici.
     */
    fun record(
        event: SocialEvent,
        withinMillis: Long = windowMillis,
        onUndelivered: (suspend (ApiError) -> Unit)? = null,
    ) {
        val held = Held(StampedSocialEvent(event, SocialEventStamp.minted(nowMillis())), owner(), onUndelivered)
        val full = synchronized(lock) {
            pending = (pending + held).takeLast(PENDING_CAP)
            sinceFlush += 1
            sinceFlush >= flushAt
        }
        if (full) flushNowAsync() else arm(withinMillis)
    }

    /** Envoie aussitôt ce qui attend : la surface disparaît, l'app passe en arrière-plan. */
    suspend fun flushNow() {
        val batch = synchronized(lock) {
            timer?.cancel()
            timer = null
            armedMillis = null
            sinceFlush = 0
            pending.also { pending = emptyList() }
        }
        val account = owner()
        val mine = batch.filter { it.owner == account }
        if (mine.isEmpty()) return
        val unsent = send(mine)
        if (unsent.isEmpty()) return
        synchronized(lock) {
            pending = (unsent + pending).distinctBy { it.stamped.stamp.eventId }.takeLast(PENDING_CAP)
        }
    }

    /** [flushNow] sans attente, pour les sites non suspendus comme `ViewModel.onCleared()`. */
    fun flushNowAsync() {
        scope.launch { flushNow() }
    }

    /** L'envoi part dans SA coroutine : réarmer la fenêtre n'annule jamais une requête déjà en route. */
    private fun arm(withinMillis: Long) = synchronized(lock) {
        val armed = armedMillis
        if (armed != null && armed <= withinMillis) return@synchronized
        timer?.cancel()
        armedMillis = withinMillis
        timer = scope.launch {
            delay(withinMillis)
            flushNowAsync()
        }
    }

    /** Rend ce qui doit être rejoué : le reste du lot à partir du premier paquet en échec transitoire. */
    private suspend fun send(batch: List<Held>): List<Held> {
        batch.chunked(SOCIAL_EVENTS_CAP).forEachIndexed { index, chunk ->
            val failure = attempt(chunk.map { it.stamped }) ?: return@forEachIndexed
            val unsent = if (isPermanentRejection(failure)) chunk else batch.drop(index * SOCIAL_EVENTS_CAP)
            unsent.forEach { it.onUndelivered?.invoke(failure) }
            if (!isPermanentRejection(failure)) return unsent.filter { it.onUndelivered == null }
        }
        return emptyList()
    }

    private suspend fun attempt(chunk: List<StampedSocialEvent>): ApiError? = try {
        (deliver(chunk) as? NetworkResult.Failure)?.error
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        ApiError(message = error.message ?: "delivery failed")
    }

    companion object {
        /** Le plafond d'un lot de `POST /social/events`. */
        const val SOCIAL_EVENTS_CAP = 200

        /** Une longue panne ne fait pas enfler la file au-delà : les plus anciennes partent. */
        const val PENDING_CAP = 500

        /** Ce qu'une impression attend au plus : elle n'a aucun effet que quelqu'un regarde en direct. */
        const val WINDOW_MILLIS = 15_000L

        /** Un défilement rapide n'attend pas la fin de la fenêtre. */
        const val FLUSH_AT = 50

        private val REPLAYABLE_CLIENT_ERRORS = setOf(401, 408, 429)

        fun isPermanentRejection(error: ApiError): Boolean {
            val status = error.httpStatus
            if (status == null) return error.code == "PARSE"
            return status in 400..499 && status !in REPLAYABLE_CLIENT_ERRORS
        }
    }
}
