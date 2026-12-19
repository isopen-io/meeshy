package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallFeedbackIssue
import me.meeshy.sdk.model.call.CallQualityFeedback
import me.meeshy.sdk.model.call.CallState
import org.junit.Test

class CallFeedbackControllerTest {
    private class Ledger(var last: Long? = null) : CallFeedbackLedger {
        override fun lastPromptAtMs(): Long? = last
        override fun recordPrompt(atMs: Long) { last = atMs }
    }

    private class Clock(var elapsed: Long = 0L, var wall: Long = 1_000_000_000L) : CallClock {
        override fun nowMs(): Long = wall
        override fun elapsedMs(): Long = elapsed
    }

    private val ledger = Ledger()
    private val clock = Clock()
    private val sent = mutableListOf<CallQualityFeedback>()
    private var roll = 0.9

    private val controller = CallFeedbackController(ledger, { sent += it }, { roll }, clock)

    private fun session(isVideo: Boolean = false, callId: String = "c1") =
        CallSessionInfo(callId, CallConfig(peerId = "p", peerName = "Ana", isVideo = isVideo, isOutgoing = true))

    private fun step(previous: CallState, next: CallState, session: CallSessionInfo = session()) =
        controller.onTransition(previous, next, session)

    private fun connectedFor(seconds: Long, session: CallSessionInfo = session()) {
        step(CallState.Idle, CallState.Connecting, session)
        step(CallState.Connecting, CallState.Connected, session)
        clock.elapsed += seconds * 1000
    }

    private fun end(reason: CallEndReason, session: CallSessionInfo = session()) =
        step(CallState.Connected, CallState.Ended(reason), session)

    @Test
    fun `a 9 second call asks nothing`() {
        roll = 0.0
        connectedFor(9)
        end(CallEndReason.Local)
        assertThat(controller.prompt.value).isNull()
    }

    @Test
    fun `a lost connection always asks`() {
        connectedFor(30)
        end(CallEndReason.ConnectionLost)
        assertThat(controller.prompt.value).isEqualTo(CallFeedbackPrompt("c1", "Ana", false))
    }

    @Test
    fun `the draw decides a quiet call`() {
        roll = 0.19
        connectedFor(30)
        end(CallEndReason.Local)
        assertThat(controller.prompt.value).isNotNull()
    }

    @Test
    fun `a draw of 0_21 asks nothing and leaves the ledger untouched`() {
        roll = 0.21
        connectedFor(30)
        end(CallEndReason.Local)
        assertThat(controller.prompt.value).isNull()
        assertThat(ledger.last).isNull()
    }

    @Test
    fun `a second ask within 24 hours is refused`() {
        connectedFor(30)
        end(CallEndReason.ConnectionLost)
        controller.dismiss()
        connectedFor(30)
        end(CallEndReason.ConnectionLost)
        assertThat(controller.prompt.value).isNull()
        clock.wall += 24L * 60 * 60 * 1000
        connectedFor(30)
        end(CallEndReason.ConnectionLost)
        assertThat(controller.prompt.value).isNotNull()
    }

    @Test
    fun `a reconnection makes a quiet call troubled`() {
        connectedFor(30)
        step(CallState.Connected, CallState.Reconnecting(1))
        step(CallState.Reconnecting(1), CallState.Connected)
        end(CallEndReason.Remote)
        assertThat(controller.prompt.value).isNotNull()
    }

    @Test
    fun `a degraded link makes a quiet call troubled`() {
        connectedFor(30)
        controller.onLinkDegraded(session())
        end(CallEndReason.Local)
        assertThat(controller.prompt.value).isNotNull()
    }

    @Test
    fun `trouble does not leak into the next call`() {
        connectedFor(30)
        controller.onLinkDegraded(session())
        end(CallEndReason.Local)
        controller.dismiss()
        clock.wall += 24L * 60 * 60 * 1000
        connectedFor(30, session(callId = "c2"))
        end(CallEndReason.Local, session(callId = "c2"))
        assertThat(controller.prompt.value).isNull()
    }

    @Test
    fun `a call that never connected asks nothing`() {
        roll = 0.0
        step(CallState.Idle, CallState.Ringing(isOutgoing = true))
        step(CallState.Ringing(true), CallState.Ended(CallEndReason.Missed))
        assertThat(controller.prompt.value).isNull()
    }

    @Test
    fun `an unknown call id asks nothing`() {
        connectedFor(30, session(callId = ""))
        end(CallEndReason.ConnectionLost, session(callId = ""))
        assertThat(controller.prompt.value).isNull()
    }

    @Test
    fun `an audio call carries its audio flag and a video call its own`() {
        connectedFor(30, session(isVideo = true))
        end(CallEndReason.ConnectionLost, session(isVideo = true))
        assertThat(controller.prompt.value?.isVideo).isTrue()
    }

    @Test
    fun `a new call clears the pending prompt`() {
        connectedFor(30)
        end(CallEndReason.ConnectionLost)
        step(CallState.Idle, CallState.Ringing(isOutgoing = false), session(callId = "c2"))
        assertThat(controller.prompt.value).isNull()
    }

    @Test
    fun `submit emits the feedback and closes, dismiss closes without emitting`() {
        connectedFor(30)
        end(CallEndReason.ConnectionLost)
        controller.submit(CallQualityFeedback.of("c1", 2, listOf(CallFeedbackIssue.ECHO))!!)
        assertThat(sent.single().rating).isEqualTo(2)
        assertThat(controller.prompt.value).isNull()

        clock.wall += 24L * 60 * 60 * 1000
        connectedFor(30, session(callId = "c3"))
        end(CallEndReason.ConnectionLost, session(callId = "c3"))
        controller.dismiss()
        assertThat(sent).hasSize(1)
        assertThat(controller.prompt.value).isNull()
    }

    @Test
    fun `a feedback for another call is ignored`() {
        connectedFor(30)
        end(CallEndReason.ConnectionLost)
        controller.submit(CallQualityFeedback.of("other", 5, emptyList())!!)
        assertThat(sent).isEmpty()
        assertThat(controller.prompt.value).isNotNull()
    }
}
