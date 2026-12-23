package me.meeshy.app.calls

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flow
import me.meeshy.sdk.model.call.CallParticipantArrival
import me.meeshy.sdk.model.call.CallPeerReconnectedPayload
import me.meeshy.sdk.model.call.CallPeerReconnectingPayload
import me.meeshy.sdk.model.call.CallRules
import me.meeshy.sdk.socket.CallSignalManager
import javax.inject.Inject
import javax.inject.Singleton

/**
 * #25359 — the gateway's `call:peer-reconnecting` / `call:peer-reconnected` (#24471): another participant lost their
 * network and comes back. A seam, like [CallRecordingMoments]: a gateway older than #24471 never emits them, and
 * [None] is the behaviour of a call that never hears of it.
 *
 * [returned] is the OTHER way back: a peer whose socket died rejoins through a fresh `call:join`, and the gateway
 * announces it by `call:participant-joined` — a gateway older than #25850 sends nothing else, a newer one adds
 * `call:peer-reconnected` when it had announced the drop itself (`call-peer-reconnection.ts`). Without [returned],
 * « X se reconnecte… » would stay up for the whole grace over someone already back on an older gateway.
 */
interface CallPeerReconnectionSignals {
    val reconnecting: Flow<CallPeerReconnectingPayload>
    val reconnected: Flow<CallPeerReconnectedPayload>
    val returned: Flow<CallParticipantArrival>

    companion object {
        val None: CallPeerReconnectionSignals = object : CallPeerReconnectionSignals {
            override val reconnecting: Flow<CallPeerReconnectingPayload> = emptyFlow()
            override val reconnected: Flow<CallPeerReconnectedPayload> = emptyFlow()
            override val returned: Flow<CallParticipantArrival> = emptyFlow()
        }
    }
}

/**
 * #25359 — how long the one who stayed keeps reading « X se reconnecte… » when nothing comes: the SERVER's grace. The
 * gateway keeps a lost participant `CALL_REJOIN_GRACE_MS`, extended by 15 s slices up to the heartbeat silence
 * (`services/gateway/src/socketio/call-rejoin.ts` `DISCONNECT_GRACE_MS` / `MAX_GRACE_EXTENSIONS`), then sends them away
 * (`call:participant-left`) or ends the call. A mark still up past it means its end was lost on the wire: it lifts by
 * itself. Re-armed by each attempt of the same peer.
 */
fun interface CallPeerReconnectionGrace {
    fun countdown(): Flow<Unit>

    companion object {
        const val GRACE_MS: Long = CallRules.HEARTBEAT_TIMEOUT_MS

        val Default = CallPeerReconnectionGrace { flow { delay(GRACE_MS); emit(Unit) } }
    }
}

@Singleton
class RealCallPeerReconnectionGrace @Inject constructor() : CallPeerReconnectionGrace {
    override fun countdown(): Flow<Unit> = CallPeerReconnectionGrace.Default.countdown()
}

@Singleton
class SocketCallPeerReconnectionSignals @Inject constructor(signals: CallSignalManager) : CallPeerReconnectionSignals {
    override val reconnecting: Flow<CallPeerReconnectingPayload> = signals.peerReconnecting
    override val reconnected: Flow<CallPeerReconnectedPayload> = signals.peerReconnected
    override val returned: Flow<CallParticipantArrival> = signals.participantArrivals
}

@Module
@InstallIn(SingletonComponent::class)
interface CallPeerReconnectionSignalsModule {
    @Binds
    fun bindCallPeerReconnectionSignals(impl: SocketCallPeerReconnectionSignals): CallPeerReconnectionSignals

    @Binds
    fun bindCallPeerReconnectionGrace(impl: RealCallPeerReconnectionGrace): CallPeerReconnectionGrace
}
