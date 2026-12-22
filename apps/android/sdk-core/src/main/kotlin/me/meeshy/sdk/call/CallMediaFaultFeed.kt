package me.meeshy.sdk.call

import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import me.meeshy.sdk.model.call.CallMediaFault
import javax.inject.Inject
import javax.inject.Singleton

/** Where the media stack says it failed — iOS `CallMediaFaultReporting`. */
public fun interface CallMediaFaultReporting {
    public fun report(stage: String, description: String?)

    public companion object {
        public val None: CallMediaFaultReporting = CallMediaFaultReporting { _, _ -> }
    }
}

/**
 * Le relais des incidents média vers le journal réseau (iOS `CallMediaFaultFeed`, #8698) : caméra refusée ou absente à
 * l'ouverture de l'appel ou en plein appel ([WebRtcEngine]), capteur retiré, en erreur ou gelé ([CallCameraEvents]).
 * Un relais partagé, comme [CallDataProfileFeed] : le journal l'entend sans que la pile WebRTC soit construite avant
 * l'appel. Chaque raison est déjà bornée à 120 caractères.
 */
@Singleton
public class CallMediaFaultFeed @Inject constructor() : CallMediaFaultReporting {
    private val subject = MutableSharedFlow<String>(extraBufferCapacity = BUFFER)

    public val faults: SharedFlow<String> = subject.asSharedFlow()

    override fun report(stage: String, description: String?) {
        subject.tryEmit(CallMediaFault.reason(stage, description))
    }

    private companion object {
        const val BUFFER = 16
    }
}
