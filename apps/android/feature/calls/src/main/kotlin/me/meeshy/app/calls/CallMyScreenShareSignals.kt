package me.meeshy.app.calls

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.map
import me.meeshy.sdk.model.call.screenshare.CallScreenSharePhase
import javax.inject.Inject
import javax.inject.Singleton

/**
 * #24130 — whether I share my screen, for MY live journal: the gateway relays `call:media-toggled` to the others only
 * (`socket.to`), never back to me, so my own share enters my journal from the share controller itself.
 */
interface CallMyScreenShareSignals {
    val sharing: Flow<Boolean>

    companion object {
        val None: CallMyScreenShareSignals = object : CallMyScreenShareSignals {
            override val sharing: Flow<Boolean> = emptyFlow()
        }
    }
}

@Singleton
class ControllerMyScreenShareSignals @Inject constructor(controller: CallScreenShareController) : CallMyScreenShareSignals {
    override val sharing: Flow<Boolean> =
        controller.state.map { it.phase == CallScreenSharePhase.Sharing }.distinctUntilChanged()
}

@Module
@InstallIn(SingletonComponent::class)
interface CallMyScreenShareSignalsModule {
    @Binds
    fun bindCallMyScreenShareSignals(impl: ControllerMyScreenShareSignals): CallMyScreenShareSignals
}
