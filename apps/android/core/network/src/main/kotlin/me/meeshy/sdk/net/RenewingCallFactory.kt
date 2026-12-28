package me.meeshy.sdk.net

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Request
import java.io.IOException
import java.util.concurrent.atomic.AtomicReference

/**
 * **Un jeton échu se renouvelle AVANT la mise en file de l'appel, jamais dedans** (#26657). OkHttp ne tient que cinq appels
 * à la fois par hôte : cinq lectures qui attendaient le jeton dans leur fil prenaient les cinq créneaux, et plus rien ne
 * passait, le renouvellement compris. Ici l'attente ne tient ni fil ni créneau, et annuler l'appel la termine aussitôt.
 *
 * Un renouvellement qui n'aboutit pas ne bloque pas l'envoi : le 401 de la passerelle prend le relais. Un appel demandé
 * sous une session finie pendant l'attente ne part pas sous la suivante ([SessionEndedDuringRequestException]).
 */
public class RenewingCallFactory(
    private val delegate: Call.Factory,
    private val refresher: SessionRefresher,
    private val transition: SessionTransitionFlags,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Default),
) : Call.Factory {

    override fun newCall(request: Request): Call = RenewingCall(delegate.newCall(request))

    private inner class RenewingCall(private val sent: Call) : Call by sent {
        private val askedUnder = transition.generation
        private val waiting = AtomicReference<Callback?>(null)

        override fun enqueue(responseCallback: Callback) {
            val expired = refresher.jwtToRenewBefore(sent.request()) ?: return sent.enqueue(responseCallback)
            check(waiting.compareAndSet(null, responseCallback)) { "Already Executed" }
            if (sent.isCanceled()) return abandon()
            scope.launch {
                runCatching { refresher.renew(expired, sentUnderGeneration = askedUnder) }
                depart()
            }
        }

        private fun depart() {
            val callback = waiting.getAndSet(null) ?: return
            if (transition.generation != askedUnder) return callback.onFailure(this, SessionEndedDuringRequestException())
            sent.enqueue(callback)
        }

        override fun cancel() {
            sent.cancel()
            abandon()
        }

        private fun abandon() {
            waiting.getAndSet(null)?.onFailure(this, IOException("Canceled"))
        }

        override fun isExecuted(): Boolean = waiting.get() != null || sent.isExecuted()

        override fun clone(): Call = RenewingCall(sent.clone())
    }
}
