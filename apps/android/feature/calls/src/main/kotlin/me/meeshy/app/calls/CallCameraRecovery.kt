package me.meeshy.app.calls

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * La reprise d'une caméra que le système a retirée en plein appel (iOS : fin d'interruption de la session de capture).
 * Elle attend que [start] l'y autorise (caméra libre, appel visible, pas d'attente), relance la capture, et seule la
 * première image la confirme ; [start] reçoit le verdict et dit si l'affaire est close ou s'il faut attendre de nouveau
 * (l'appel est passé en attente pendant la reprise). Une seule reprise à la fois ; un choix de l'utilisateur l'annule.
 */
internal class CallCameraRecovery(
    private val scope: CoroutineScope,
    private val frameTimeoutMs: Long = FRAME_TIMEOUT_MS,
) {
    private var job: Job? = null
    private var firstFrame: CompletableDeferred<Unit>? = null

    /** Le capteur a rendu une image : la reprise en cours, s'il y en a une, a réussi. */
    fun onFirstFrame() {
        firstFrame?.complete(Unit)
    }

    fun start(retryAllowed: Flow<Boolean>, restart: () -> Boolean, settle: (restarted: Boolean) -> Boolean) {
        cancel()
        job = scope.launch {
            do {
                retryAllowed.first { it }
                val frame = CompletableDeferred<Unit>().also { firstFrame = it }
                val restarted = restart() && withTimeoutOrNull(frameTimeoutMs) { frame.await() } != null
                firstFrame = null
            } while (!settle(restarted))
        }
    }

    fun cancel() {
        job?.cancel()
        job = null
        firstFrame = null
    }

    companion object {
        /** Le temps laissé à la caméra rouverte pour rendre sa première image avant le repli en audio. */
        const val FRAME_TIMEOUT_MS = 3_000L
    }
}
