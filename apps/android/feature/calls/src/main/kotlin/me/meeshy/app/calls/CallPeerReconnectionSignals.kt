package me.meeshy.app.calls

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import me.meeshy.sdk.model.call.CallPeerReconnectedPayload
import me.meeshy.sdk.model.call.CallPeerReconnectingPayload
import me.meeshy.sdk.socket.CallSignalManager
import javax.inject.Inject
import javax.inject.Singleton

/**
 * #25359 — the gateway's `call:peer-reconnecting` / `call:peer-reconnected` (#24471): another participant lost their
 * network and comes back. A seam, like [CallRecordingMoments]: a gateway older than #24471 never emits them, and
 * [None] is the behaviour of a call that never hears of it.
 */
interface CallPeerReconnectionSignals {
    val reconnecting: Flow<CallPeerReconnectingPayload>
    val reconnected: Flow<CallPeerReconnectedPayload>

    companion object {
        val None: CallPeerReconnectionSignals = object : CallPeerReconnectionSignals {
            override val reconnecting: Flow<CallPeerReconnectingPayload> = emptyFlow()
            override val reconnected: Flow<CallPeerReconnectedPayload> = emptyFlow()
        }
    }
}

@Singleton
class SocketCallPeerReconnectionSignals @Inject constructor(signals: CallSignalManager) : CallPeerReconnectionSignals {
    override val reconnecting: Flow<CallPeerReconnectingPayload> = signals.peerReconnecting
    override val reconnected: Flow<CallPeerReconnectedPayload> = signals.peerReconnected
}

@Module
@InstallIn(SingletonComponent::class)
interface CallPeerReconnectionSignalsModule {
    @Binds
    fun bindCallPeerReconnectionSignals(impl: SocketCallPeerReconnectionSignals): CallPeerReconnectionSignals
}
