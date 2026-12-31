package me.meeshy.app.calls

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import me.meeshy.sdk.model.call.CallEndDecision
import me.meeshy.sdk.model.call.CallEndEmission
import me.meeshy.sdk.model.call.CallPendingEnd
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.socket.CallSignalManager
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Émet `call:end` / `call:reject` de façon fiable (iOS `emitCallEndReliably` + réconciliation). Un raccroché que la
 * passerelle ne reçoit jamais laisse le pair dans un appel zombie : la fin reste donc due dans le
 * `CallPendingEndLedger` jusqu'à son accusé, et [CallCatchUp] la rejoue à chaque authentification de la socket. Une
 * coupure emporte l'accusé sans prévenir : seul un accusé positif efface la dette. La passerelle est idempotente sur
 * `call:end`.
 */
@Singleton
class CallEndReconciler @Inject constructor(
    private val signals: CallSignalManager,
) {
    private val lock = Any()
    private var emission = CallEndEmission()

    /** La portée des vols de signalisation qui survivent à l'écran (#22400) : un accusé tardif y est encore lu. */
    internal val survivor: CoroutineScope by lazy { CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate) }

    /** Les fins encore en attente d'un rejeu (lecture pour les témoins). */
    val pending: List<CallPendingEnd> get() = synchronized(lock) { emission.ledger.pending }

    /** Demande la fin de [callId] : idempotente (une seconde demande est sans effet), raison hors schéma retirée. */
    fun end(callId: String, reason: String? = null) {
        val decision = synchronized(lock) {
            val (decision, next) = emission.request(callId, reason)
            emission = next
            decision
        }
        if (decision is CallEndDecision.Emit) send(decision.callId, decision.reason)
    }

    /**
     * Le refus prononcé depuis la notification, socket froide comprise. Il ne compte pas comme la fin de [callId] : un appel
     * de groupe refusé peut encore se rejoindre, et le raccrocher ensuite doit partir.
     */
    fun decline(callId: String) = send(callId, CallEndEmission.REJECTED)

    /**
     * La personne rejoint [callId] : la fin due d'un raccroché précédent partirait APRÈS le `call:join` et la sortirait de
     * l'appel. Elle est rendue à qui rejoint, pour redevenir due si la jonction échoue ; raccrocher ensuite repart.
     */
    fun joining(callId: String): CallPendingEnd? = synchronized(lock) {
        val (owed, next) = emission.joining(callId)
        emission = next
        owed
    }

    private fun send(callId: String, reason: String?) {
        synchronized(lock) { emission = emission.unacknowledged(callId, reason) }
        if (!signals.isSocketConnected) {
            // Émission au mieux (la socket peut se rouvrir sous la main), puis rejeu garanti à l'authentification.
            signals.emitEnd(callId, reason)
            return
        }
        signals.emitEndAcked(callId, reason) { acked ->
            when {
                acked -> counted(callId)
                stillOwed(callId) -> signals.emitEnd(callId, reason)
            }
        }
    }

    /** La passerelle a pris la fin de [callId] en compte, par la socket ou par REST : elle n'est plus due. */
    internal fun counted(callId: String) = synchronized(lock) { emission = emission.acknowledged(callId) }

    private fun stillOwed(callId: String): Boolean = synchronized(lock) { emission.owes(callId) }

    /** La passerelle connaît le compte de la socket : toutes les fins dues repartent, refus compris, dans l'ordre. */
    fun onSocketAuthenticated() {
        val entries = synchronized(lock) {
            val (drained, next) = emission.replayOnReconnect()
            emission = next
            drained
        }
        entries.forEach { send(it.callId, it.reason) }
    }

    /** Le compte se ferme : ses fins encore dues partent avec lui, jamais au nom du suivant. */
    internal fun forgetAccount() = synchronized(lock) { emission = CallEndEmission() }
}

@Module
@InstallIn(SingletonComponent::class)
internal object CallEndReconcilerModule {
    /** Paresseux : le vidage de session s'assemble avant les sockets, il ne doit pas les construire. */
    @Provides
    @IntoSet
    fun perAccount(ends: dagger.Lazy<CallEndReconciler>): PerAccountCache = object : PerAccountCache {
        override suspend fun clear() = ends.get().forgetAccount()
    }
}
