package me.meeshy.app.calls

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.call.CallInitiateResult

/**
 * Les `call:initiate` en attente de leur accusé (#22400). Chaque vol part dans la portée du [reconciler], qui survit à
 * l'écran : un accusé arrivé après la fin du ViewModel est encore lu, et l'appel qu'il a ouvert côté serveur se ferme
 * par le même chemin que toute fin ([CallEndReconciler.end], idempotent). Un vol reste en attente tant que l'écran n'a
 * pas lu son accusé : une annulation de l'attente ne le retire pas. Tout se passe sur le thread principal (l'écran et la
 * portée du [reconciler] y tournent) : la liste n'a pas de verrou.
 */
internal class CallInitiateFlights(private val reconciler: CallEndReconciler) {
    private var pending: List<Deferred<CallInitiateResult>> = emptyList()

    /** Lance [emit] hors du ViewModel et attend son accusé ; le vol n'est réglé qu'une fois l'accusé rendu à l'écran. */
    suspend fun await(emit: suspend () -> CallInitiateResult): CallInitiateResult {
        val flight = reconciler.survivor.async { emit() }
        pending = pending + flight
        val result = flight.await()
        pending = pending - flight
        return result
    }

    /** L'écran part avant l'accusé : chaque vol encore en attente ferme, à son arrivée, l'appel qu'il a ouvert. */
    fun handOff() {
        pending.forEach { flight ->
            reconciler.survivor.launch {
                val result = try {
                    flight.await()
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    return@launch
                }
                if (result is CallInitiateResult.Success) reconciler.end(result.ack.callId)
            }
        }
        pending = emptyList()
    }
}
