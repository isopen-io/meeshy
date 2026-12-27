package me.meeshy.sdk.socket

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import timber.log.Timber

/**
 * La mesure d'aller-retour de la socket : un `heartbeat` portant `clientTime`, que la passerelle rend dans
 * `heartbeat:ack`. Elle ne bat que tant que quelqu'un REGARDE la mesure ([observed]) — aussitôt, puis toutes les
 * [intervalMs]. Sans lecteur, aucun message ne part : la présence tient par le pong du transport, que la passerelle
 * compte comme un battement (`AuthHandler.handleEnginePong`, #26648).
 *
 * Possède sa boucle : une coroutine annulable du [scope] fourni, remplacée à chaque [start] et arrêtée par [stop].
 */
internal class SocketHeartbeat(
    private val scope: CoroutineScope,
    private val observed: Flow<Boolean>,
    private val intervalMs: Long = INTERVAL_MS,
    private val nowEpochMs: () -> Long = System::currentTimeMillis,
) {
    private var loop: Job? = null

    @Synchronized
    fun start(emit: (clientTimeMs: Long) -> Unit) {
        loop?.cancel()
        loop = scope.launch {
            observed.distinctUntilChanged().collectLatest { watched -> if (watched) beat(emit) }
        }
    }

    private suspend fun beat(emit: (clientTimeMs: Long) -> Unit) {
        while (currentCoroutineContext().isActive) {
            try {
                emit(nowEpochMs())
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (@Suppress("TooGenericExceptionCaught") failure: Exception) {
                Timber.w(failure, "Socket: heartbeat non emis")
            }
            delay(intervalMs)
        }
    }

    @Synchronized
    fun stop() {
        loop?.cancel()
        loop = null
    }

    companion object {
        const val INTERVAL_MS: Long = 30_000L
    }
}
