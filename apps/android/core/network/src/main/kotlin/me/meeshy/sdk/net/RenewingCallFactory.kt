package me.meeshy.sdk.net

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Request
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/**
 * **Un jeton échu se renouvelle AVANT la mise en file de l'appel, jamais dedans** (#26657). OkHttp ne tient que cinq appels
 * à la fois par hôte : cinq lectures qui attendaient le jeton dans leur fil prenaient les cinq créneaux, et plus rien ne
 * passait, le renouvellement compris. Ici l'attente ne tient ni fil ni créneau, et annuler l'appel la termine aussitôt.
 *
 * Savoir si le jeton est échu lit le coffre (Keystore, déchiffrement) : cela se fait sur [scope], jamais sur le fil qui
 * demande l'appel, souvent celui de l'écran. Ses fils lui sont réservés : un appel part même quand tout `Dispatchers.IO`
 * est pris.
 *
 * Un renouvellement qui n'aboutit pas ne bloque pas l'envoi : le 401 de la passerelle prend le relais. Un appel demandé
 * sous une session finie avant son départ ne part pas sous la suivante ([SessionEndedDuringRequestException]) ; celui qui
 * porte déjà son identité (la fermeture de la session quittée) part toujours.
 */
public class RenewingCallFactory(
    private val delegate: Call.Factory,
    private val refresher: SessionRefresher,
    private val transition: SessionTransitionFlags,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(VAULT_READERS)),
) : Call.Factory {

    override fun newCall(request: Request): Call = RenewingCall(delegate.newCall(request))

    private inner class RenewingCall(private val sent: Call) : Call by sent {
        private val askedUnder = transition.generation
        private val launched = AtomicBoolean(false)
        private val waiting = AtomicReference<Callback?>(null)

        override fun execute(): Response {
            launchOnce()
            return sent.execute()
        }

        override fun enqueue(responseCallback: Callback) {
            launchOnce()
            waiting.set(responseCallback)
            if (sent.isCanceled()) return abandon()
            scope.launch {
                runCatching { renewIfDue() }
                depart()
            }
        }

        private fun launchOnce() = check(launched.compareAndSet(false, true)) { "Already Executed" }

        private suspend fun renewIfDue() {
            val expired = refresher.jwtToRenewBefore(sent.request()) ?: return
            refresher.renew(expired, sentUnderGeneration = askedUnder)
        }

        private fun depart() {
            val callback = waiting.getAndSet(null) ?: return
            if (belongsToAnEndedSession()) return callback.onFailure(this, SessionEndedDuringRequestException())
            sent.enqueue(callback)
        }

        private fun belongsToAnEndedSession(): Boolean =
            transition.generation != askedUnder && sent.request().takesSessionIdentity()

        override fun cancel() {
            sent.cancel()
            abandon()
        }

        private fun abandon() {
            waiting.getAndSet(null)?.onFailure(this, IOException("Canceled"))
        }

        override fun isExecuted(): Boolean = launched.get()

        override fun clone(): Call = RenewingCall(sent.clone())
    }

    private companion object {
        const val VAULT_READERS = 4
    }
}
