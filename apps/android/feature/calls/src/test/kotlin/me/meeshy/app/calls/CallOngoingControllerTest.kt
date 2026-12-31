package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.ActiveCallIdentity
import me.meeshy.sdk.model.call.ActiveCallIdentity.Presence
import me.meeshy.sdk.model.ongoing.CallActivityLaw
import me.meeshy.sdk.model.ongoing.CallActivityPhase
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class CallOngoingControllerTest {

    private class FakeLauncher : CallServiceLauncher {
        var starts = 0
        var stops = 0
        override fun start() { starts += 1 }
        override fun stop() { stops += 1 }
    }

    private val wording = object : CallOngoingWording {
        override fun current() = CallActivityLaw.Wording("Ringing", "Connecting", "Audio", "Video", "Hold", "Reconnecting", "Ended")
    }
    private var now = 10_000L
    private val clock = object : CallClock {
        override fun nowMs() = now
    }

    private val holder = ActiveCallSnapshotHolder()
    private val launcher = FakeLauncher()
    private val controller = CallOngoingController(holder, CallServiceController(launcher), wording, clock)
    private var hangUps = 0
    private var mutes = 0

    private fun ui(
        status: CallStatus,
        muted: Boolean = false,
        caption: String? = null,
    ) = CallUiState(
        status = status,
        peerName = "Alice",
        isVideoCall = false,
        isMuted = muted,
        isCameraOn = false,
        isSpeakerOn = false,
        endReason = null,
        reconnectAttempt = 0,
        durationLabel = null,
        captionText = caption,
    )

    private fun TestScope.attach(state: MutableStateFlow<CallUiState>) {
        controller.attach(this, state, onHangUp = { hangUps += 1 }, onToggleMute = { mutes += 1 })
        runCurrent()
    }

    private fun phase(): CallActivityPhase? = holder.snapshot.value?.phase

    @Test
    fun `an incoming ring opens nothing`() = runTest {
        val state = MutableStateFlow(ui(CallStatus.INCOMING))
        attach(state)
        assertThat(holder.snapshot.value).isNull()
        assertThat(launcher.starts).isEqualTo(0)
        controller.detach()
    }

    @Test
    fun `answering opens the notification and starts the service`() = runTest {
        val state = MutableStateFlow(ui(CallStatus.INCOMING))
        attach(state)
        state.value = ui(CallStatus.CONNECTING)
        runCurrent()
        assertThat(phase()).isEqualTo(CallActivityPhase.Connecting)
        assertThat(launcher.starts).isEqualTo(1)
        controller.detach()
    }

    @Test
    fun `placing a call opens the notification straight away`() = runTest {
        val state = MutableStateFlow(ui(CallStatus.OUTGOING_RINGING))
        attach(state)
        assertThat(phase()).isEqualTo(CallActivityPhase.Ringing)
        controller.detach()
    }

    @Test
    fun `the chronometer base is the instant the call connected`() = runTest {
        val state = MutableStateFlow(ui(CallStatus.CONNECTING))
        attach(state)
        state.value = ui(CallStatus.CONNECTED)
        runCurrent()
        advanceTimeBy(CallOngoingController.DEBOUNCE_MS + 1)
        now = 99_000L
        state.value = ui(CallStatus.RECONNECTING)
        advanceTimeBy(CallOngoingController.DEBOUNCE_MS + 1)
        assertThat(holder.snapshot.value?.connectedSinceEpochMs).isEqualTo(10_000L)
        controller.detach()
    }

    @Test
    fun `updates are debounced by 250 ms and only the last one lands`() = runTest {
        val state = MutableStateFlow(ui(CallStatus.CONNECTED))
        attach(state)
        state.value = ui(CallStatus.CONNECTED, muted = true)
        runCurrent()
        assertThat(holder.snapshot.value?.isMuted).isFalse()
        state.value = ui(CallStatus.CONNECTED, muted = false, caption = null)
        state.value = ui(CallStatus.CONNECTED, muted = true)
        advanceTimeBy(CallOngoingController.DEBOUNCE_MS - 1)
        assertThat(holder.snapshot.value?.isMuted).isFalse()
        advanceTimeBy(2)
        assertThat(holder.snapshot.value?.isMuted).isTrue()
        controller.detach()
    }

    @Test
    fun `the microphone state reaches the holder at once, while the notification still waits for its debounce`() = runTest {
        val state = MutableStateFlow(ui(CallStatus.CONNECTED))
        attach(state)
        advanceTimeBy(CallOngoingController.DEBOUNCE_MS + 1)

        controller.microphoneMuted(true)

        assertThat(holder.microphoneMuted.value).isTrue()
        assertThat(holder.snapshot.value?.isMuted).isFalse()
        controller.detach()
        assertThat(holder.microphoneMuted.value).isFalse()
    }

    @Test
    fun `a fresh call state resets the microphone state, even before the notification debounce`() = runTest {
        val state = MutableStateFlow(ui(CallStatus.CONNECTED, muted = true))
        attach(state)
        assertThat(holder.microphoneMuted.value).isTrue()

        state.value = ui(CallStatus.CONNECTED, muted = false)
        runCurrent()

        assertThat(holder.microphoneMuted.value).isFalse()
        controller.detach()
    }

    @Test
    fun `the end of the call publishes the final state at once`() = runTest {
        val state = MutableStateFlow(ui(CallStatus.CONNECTED))
        attach(state)
        state.value = ui(CallStatus.ENDED)
        runCurrent()
        assertThat(phase()).isEqualTo(CallActivityPhase.Ended)
        assertThat(launcher.stops).isEqualTo(0)
        controller.detach()
    }

    @Test
    fun `captions of a call with unknown encryption never reach the notification`() = runTest {
        val state = MutableStateFlow(ui(CallStatus.CONNECTED, caption = "bonjour"))
        attach(state)
        assertThat(holder.snapshot.value?.caption).isNull()
        controller.detach()
    }

    @Test
    fun `the notification buttons reach the call and detach stops the service`() = runTest {
        val state = MutableStateFlow(ui(CallStatus.CONNECTED))
        attach(state)
        holder.hangUp()
        holder.toggleMute()
        assertThat(hangUps).isEqualTo(1)
        assertThat(mutes).isEqualTo(1)
        controller.detach()
        assertThat(holder.snapshot.value).isNull()
        assertThat(launcher.stops).isEqualTo(1)
        holder.hangUp()
        assertThat(hangUps).isEqualTo(1)
    }

    private fun TestScope.attachWithIds(state: MutableStateFlow<CallUiState>, callId: String = "call-1", conversationId: String = "conv-1") {
        controller.attach(this, state, onHangUp = {}, onToggleMute = {}, callIds = { callId to conversationId })
        runCurrent()
    }

    @Test
    fun `the device identity names the call and its conversation while connected`() = runTest {
        attachWithIds(MutableStateFlow(ui(CallStatus.CONNECTED)))
        assertThat(holder.identity.value.presenceInCall("call-1")).isEqualTo(Presence.InTheCall)
        assertThat(holder.identity.value.presenceInConversation("conv-1")).isEqualTo(Presence.InTheCall)
        controller.detach()
    }

    @Test
    fun `an incoming ring is published as ringing here even though the notification opens nothing`() = runTest {
        attachWithIds(MutableStateFlow(ui(CallStatus.INCOMING)))
        assertThat(holder.snapshot.value).isNull()
        assertThat(holder.identity.value.presenceInCall("call-1")).isEqualTo(Presence.RingingHere)
        controller.detach()
    }

    @Test
    fun `the end of the call is published as ended here`() = runTest {
        val state = MutableStateFlow(ui(CallStatus.CONNECTED))
        attachWithIds(state)
        state.value = ui(CallStatus.ENDED)
        runCurrent()
        assertThat(holder.identity.value.presenceInCall("call-1")).isEqualTo(Presence.EndedHere)
        controller.detach()
    }

    @Test
    fun `a call id not yet known by the server matches no bubble but its conversation is already ours`() = runTest {
        attachWithIds(MutableStateFlow(ui(CallStatus.OUTGOING_RINGING)), callId = "")
        assertThat(holder.identity.value.presenceInCall("call-1")).isEqualTo(Presence.NotIn)
        assertThat(holder.identity.value.presenceInConversation("conv-1")).isEqualTo(Presence.InTheCall)
        controller.detach()
    }

    @Test
    fun `detach clears the device identity`() = runTest {
        attachWithIds(MutableStateFlow(ui(CallStatus.CONNECTED)))
        controller.detach()
        assertThat(holder.identity.value).isEqualTo(ActiveCallIdentity.NONE)
    }

    @Test
    fun `the call id the server names later reaches the identity without waiting for the screen to change`() = runTest {
        var callId = ""
        controller.attach(this, MutableStateFlow(ui(CallStatus.OUTGOING_RINGING)), onHangUp = {}, onToggleMute = {}, callIds = { callId to "conv-1" })
        runCurrent()

        callId = "call-1"
        controller.callIdsChanged()

        assertThat(holder.identity.value.presenceInCall("call-1")).isEqualTo(Presence.InTheCall)
        controller.detach()
    }

    @Test
    fun `a call id named before any state stays unpublished until the call shows`() = runTest {
        controller.callIdsChanged()
        assertThat(holder.identity.value).isEqualTo(ActiveCallIdentity.NONE)
    }

    @Test
    fun `un chat range pendant l appel perd son nom sur la notification sans attendre, et ce qui s y dit s efface`() = runTest {
        val locks = kernelLocks()
        val controller = CallOngoingController(holder, CallServiceController(launcher), wording, clock, callNames(locks))
        val state = MutableStateFlow(ui(CallStatus.CONNECTED))
        controller.attach(this, state, onHangUp = {}, onToggleMute = {}, callIds = { "call-1" to "open" })
        runCurrent()
        assertThat(holder.snapshot.value?.title).isEqualTo("Alice")

        locks.setLock("open", "2222")
        check(locks.moveToKernel("open"))
        runCurrent()
        assertThat(holder.snapshot.value?.title).isEqualTo(NEUTRAL)
        assertThat(launcher.starts).isEqualTo(1)

        locks.removeLock("open")
        runCurrent()
        assertThat(holder.snapshot.value?.title).isEqualTo("Alice")
        controller.detach()
    }

    @Test
    fun `un nom compose avant le rangement ne revient pas apres l anti-rebond`() = runTest {
        val locks = kernelLocks()
        val controller = CallOngoingController(holder, CallServiceController(launcher), wording, clock, callNames(locks))
        val state = MutableStateFlow(ui(CallStatus.CONNECTED))
        controller.attach(this, state, onHangUp = {}, onToggleMute = {}, callIds = { "call-1" to "open" })
        runCurrent()
        state.value = ui(CallStatus.CONNECTED, muted = true)
        runCurrent()
        locks.setLock("open", "2222")
        check(locks.moveToKernel("open"))
        advanceTimeBy(CallOngoingController.DEBOUNCE_MS + 1)
        assertThat(holder.snapshot.value?.title).isEqualTo(NEUTRAL)
        assertThat(holder.snapshot.value?.isMuted).isTrue()
        controller.detach()
    }
}
