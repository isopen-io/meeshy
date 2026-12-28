package me.meeshy.sdk.net

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import java.io.IOException

private const val CANCEL_POLL_MS = 250L

/**
 * Attend [block] dans le fil d'un appel OkHttp, qui exige une réponse bloquante, et lâche dès que l'appel est annulé :
 * quitter l'écran rend le fil et son créneau. Seule l'ATTENTE s'interrompt avec [block] ; un travail partagé que [block]
 * attend continue pour les autres.
 */
internal fun <T> awaitUnlessCanceled(isCanceled: () -> Boolean, block: suspend () -> T): T = try {
    runBlocking {
        val work = async { block() }
        val watcher = launch {
            while (!work.isCompleted) {
                if (isCanceled()) work.cancel()
                delay(CANCEL_POLL_MS)
            }
        }
        try {
            work.await()
        } finally {
            watcher.cancel()
        }
    }
} catch (canceled: CancellationException) {
    throw IOException("Canceled", canceled)
}
