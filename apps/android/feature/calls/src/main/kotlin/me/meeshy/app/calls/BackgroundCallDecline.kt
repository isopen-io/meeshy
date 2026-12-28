package me.meeshy.app.calls

import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.sdk.call.CallRecordsRepository
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.socket.CallSignalManager
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Le refus prononcé depuis la notification, app fermée ou en arrière-plan. Aucune socket ne s'ouvre avant que la personne
 * revienne dans l'app, et l'appelant entendrait sonner jusque-là : le refus part donc tout de suite par REST, comme celui
 * de la notification du web (`sw-push.js`). S'il n'aboutit pas, il reste dû et [CallCatchUp] le rejoue.
 */
@Singleton
class BackgroundCallDecline @Inject constructor(
    private val signals: CallSignalManager,
    private val ends: CallEndReconciler,
    private val records: CallRecordsRepository,
) {
    /** À appeler après [CallEndReconciler.decline]. Socket ouverte, le refus y est déjà parti : aucune requête ne s'ajoute. */
    suspend fun deliver(callId: String) {
        if (signals.isSocketConnected) return
        val answer = withTimeoutOrNull(BUDGET_MS) { records.decline(callId) }
        if (answer is NetworkResult.Success) ends.counted(callId)
    }

    internal companion object {
        /** Sous les 10 s que le système laisse à un récepteur de notification. */
        const val BUDGET_MS = 8_000L
    }
}
