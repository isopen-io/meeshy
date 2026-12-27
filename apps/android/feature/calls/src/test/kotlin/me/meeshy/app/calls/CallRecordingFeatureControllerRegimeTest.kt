package me.meeshy.app.calls

import io.mockk.mockk
import io.mockk.verify
import me.meeshy.sdk.call.CallRecordingController
import me.meeshy.sdk.model.call.CallState
import org.junit.Test

/** #22294 — le régime de la conversation se lit dès que l'appel s'établit : le panneau s'ouvre en sachant quoi dire. */
class CallRecordingFeatureControllerRegimeTest {

    private val recording: CallRecordingController = mockk(relaxed = true)
    private val feature = CallRecordingFeatureController(recording, CallRecordingCallHost())
    private val session = CallSessionInfo("c1", CallConfig(peerId = "u", peerName = "Awa", isVideo = false, isOutgoing = true, conversationId = "conv"))

    @Test
    fun `the call reads the regime once, when it becomes established`() {
        feature.onTransition(CallState.Idle, CallState.Ringing(isOutgoing = true), session)
        feature.onTransition(CallState.Ringing(isOutgoing = true), CallState.Connecting, session)
        verify(exactly = 0) { recording.verifyRegime() }

        feature.onTransition(CallState.Connecting, CallState.Connected, session)
        feature.onTransition(CallState.Connected, CallState.Connected, session)

        verify(exactly = 1) { recording.verifyRegime() }
    }

    @Test
    fun `the end of the call forgets what was read`() {
        feature.onTransition(CallState.Connected, CallState.Idle, session)

        verify(exactly = 1) { recording.callEnded() }
    }
}
