package me.meeshy.app.calls

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import me.meeshy.sdk.call.RingIceServers
import me.meeshy.sdk.model.call.CallJoinResult
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.model.call.SocketIceServer
import me.meeshy.sdk.socket.CallSignalManager
import timber.log.Timber
import javax.inject.Inject

/** Ce que le préchauffage demande à la session média : ouvrir le pair de sonnerie, lui donner un jeu TURN frais. */
interface CallWarmPair {
    fun warmIncoming(
        scope: CoroutineScope,
        callId: String,
        servedIceServers: List<SocketIceServer>,
        peerId: String,
        selfId: String,
    ): Boolean

    fun refreshWarmIceServers(iceServers: List<SocketIceServer>)
}

/** La couture du préchauffage de sonnerie : le ViewModel ne connaît que ce contrat. */
interface CallRingWarming {
    fun attach(host: CallSessionHost, pair: CallWarmPair)

    /** Un appel entrant se met à sonner : le pair s'ouvre avec les relais reçus et la salle est rejointe, sans rien envoyer d'autre. */
    fun onIncomingRing(config: CallConfig, selfId: String)

    /** Les relais que l'accusé du join de la sonnerie a servis (vide : un accusé sans relais) ; `null` tant que la salle n'est pas rejointe. */
    fun joinedServers(callId: String): List<SocketIceServer>?

    /** La salle de [callId] a été rejointe à la sonnerie. */
    fun joinedAtRing(callId: String): Boolean = joinedServers(callId) != null

    /**
     * Le décroché d'un pair préchauffé : rend les relais de la salle rejointe à la sonnerie et y lève le marqueur par un
     * `call:join` SANS lui — la passerelle compte alors l'appelé pour décroché (#24453). `null` : la salle n'est pas
     * encore rejointe, le join de sonnerie en vol s'arrête et le décroché la rejoint comme avant.
     */
    fun onAnswered(callId: String): List<SocketIceServer>?

    /** La FSM a bougé : un appel qui n'est plus actif ne laisse aucun join de sonnerie en vol. */
    fun onTransition(next: CallState)

    /** Un nouvel appel commence : rien du précédent ne lui survit. */
    fun reset()

    companion object {
        /** Sans préchauffage : le comportement d'avant lui. */
        val Inert: CallRingWarming = object : CallRingWarming {
            override fun attach(host: CallSessionHost, pair: CallWarmPair) = Unit
            override fun onIncomingRing(config: CallConfig, selfId: String) = Unit
            override fun joinedServers(callId: String): List<SocketIceServer>? = null
            override fun onAnswered(callId: String): List<SocketIceServer>? = null
            override fun onTransition(next: CallState) = Unit
            override fun reset() = Unit
        }
    }
}

/**
 * Le préchauffage de la sonnerie entrante (iOS `CallIncomingRing.startRingingPipeline` + `joinCallRoomReliably`) : dès que
 * ça sonne, le pair est ouvert avec les relais reçus et la salle est rejointe — le `call:join` de SONNERIE attend son
 * accusé 6 s et se retente UNE fois. L'offre de l'appelant, relayée aussitôt, est retenue sans réponse : rien ne part
 * avant le décroché, qui n'a plus qu'à activer le pair et répondre.
 *
 * Le join de sonnerie porte le marqueur `onRing` (#24453) : la passerelle ne le compte pas pour un décroché. Le décroché
 * le lève ([onAnswered]) par un join sans marqueur, qui n'attend rien : la réponse part sans second aller-retour.
 *
 * Un join de sonnerie qui n'a pas abouti n'est ni une panne ni un silence : l'échec est dit dans le journal, la sonnerie
 * continue, et le décroché rejoint alors la salle comme avant (sans marqueur, accusé attendu, échec montré à l'écran).
 */
class CallRingWarmupController @Inject constructor(
    private val signals: CallSignalManager,
    private val ringIceServers: RingIceServers,
) : CallRingWarming {
    private var host: CallSessionHost? = null
    private var pair: CallWarmPair? = null
    private var ring: RingJoin? = null
    private var job: Job? = null

    private class RingJoin(val callId: String) {
        var servers: List<SocketIceServer>? = null
    }

    override fun attach(host: CallSessionHost, pair: CallWarmPair) {
        this.host = host
        this.pair = pair
    }

    override fun onIncomingRing(config: CallConfig, selfId: String) {
        reset()
        val host = host ?: return
        val pair = pair ?: return
        val callId = config.callId.takeIf { it.isNotBlank() && !config.isOutgoing } ?: return
        if (!pair.warmIncoming(host.scope, callId, ringIceServers.servers(callId), config.peerId, selfId)) return
        val joining = RingJoin(callId).also { ring = it }
        job = host.scope.launch { join(joining, pair) }
    }

    private suspend fun join(joining: RingJoin, pair: CallWarmPair) {
        var result = signals.emitRingJoinAwaitingAck(joining.callId)
        if (result is CallJoinResult.Failure && isCurrent(joining)) {
            Timber.w("call %s: call:join de sonnerie sans accusé (%s), un nouvel essai", joining.callId, result.message)
            result = signals.emitRingJoinAwaitingAck(joining.callId)
        }
        if (!isCurrent(joining)) return
        when (result) {
            is CallJoinResult.Success -> {
                joining.servers = result.iceServers
                pair.refreshWarmIceServers(result.iceServers)
            }
            is CallJoinResult.Failure ->
                Timber.w("call %s: call:join de sonnerie en échec (%s), le décroché rejoindra la salle", joining.callId, result.message)
        }
    }

    private fun isCurrent(joining: RingJoin): Boolean = ring === joining && host?.callState?.isActive == true

    override fun joinedServers(callId: String): List<SocketIceServer>? =
        ring?.takeIf { it.callId == callId }?.servers

    override fun onAnswered(callId: String): List<SocketIceServer>? {
        val current = ring?.takeIf { it.callId == callId } ?: return null
        job?.cancel()
        job = null
        val servers = current.servers ?: return null
        signals.emitJoin(callId)
        return servers
    }

    override fun onTransition(next: CallState) {
        if (!next.isActive) reset()
    }

    override fun reset() {
        job?.cancel()
        job = null
        ring = null
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface CallRingWarmupModule {
    @Binds
    fun bindRingWarmup(impl: CallRingWarmupController): CallRingWarming
}
