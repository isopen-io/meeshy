package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.CallCaptureKind
import me.meeshy.sdk.model.call.CallEvent
import me.meeshy.sdk.model.call.CallMediaChannel
import me.meeshy.sdk.model.call.CallMediaTogglePayload
import me.meeshy.sdk.model.call.CallParticipantLeftPayload
import me.meeshy.sdk.model.call.CallQualityAlertPayload
import me.meeshy.sdk.model.call.CallScreenCaptureAlertPayload
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.socket.CallSignalManager
import org.junit.Test

/**
 * #24130 — le journal vivant de l'appel garde les gestes (micro, caméra, partage, arrêt d'un enregistrement d'écran), le
 * mien comme celui des autres, à une TRANSITION réelle seulement : une ré-annonce n'écrit rien, et la puce de capture ne
 * réagit qu'à la capture et à l'enregistrement d'écran.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallMediaJournalTest {

    private class FakeHost(override val scope: CoroutineScope, var state: CallState = CallState.Connected) : CallSessionHost {
        override val config = CallConfig.EMPTY
        override val callId = "call-9"
        override val selfId = "me"
        override val callState: CallState get() = state
        override val elapsedSeconds = 65L
        var groupRouted = false
        var publishes = 0
        override fun dispatch(event: CallEvent) = Unit
        override fun endOnWire(reason: String?) = Unit
        override fun endMedia() = Unit
        override fun restartMediaIce() = Unit
        override fun publish() { publishes++ }
        override fun routesGroupMediaToggle(toggle: CallMediaTogglePayload): Boolean = groupRouted
    }

    private class Rig(scope: TestScope) {
        val signals: CallSignalManager = mockk(relaxed = true)
        val toggles = MutableSharedFlow<CallMediaTogglePayload>(extraBufferCapacity = 16)
        val alerts = MutableSharedFlow<CallScreenCaptureAlertPayload>(extraBufferCapacity = 16)
        val myShare = MutableSharedFlow<Boolean>(extraBufferCapacity = 8)
        val host = FakeHost(scope.backgroundScope)
        val controller: CallPeerIndicatorsController

        init {
            every { signals.qualityAlerts } returns MutableSharedFlow<CallQualityAlertPayload>()
            every { signals.screenCaptureAlerts } returns alerts
            every { signals.participantLeft } returns MutableSharedFlow<CallParticipantLeftPayload>()
            every { signals.mediaToggles } returns toggles
            controller = CallPeerIndicatorsController(
                signals = signals,
                qualityResetTimer = object : CallQualityResetTimer {
                    override fun countdown(): Flow<Unit> = emptyFlow()
                },
                screenRecordingDetector = object : ScreenRecordingDetector {
                    override val states: Flow<Boolean> = emptyFlow()
                },
                screenshotResetTimer = { emptyFlow() },
                myScreenShare = object : CallMyScreenShareSignals {
                    override val sharing: Flow<Boolean> = myShare
                },
            ).also {
                it.attach(host)
                it.onTransition(CallState.Connected)
            }
        }

        val kinds: List<CallCaptureKind> get() = controller.indicators.liveCaptures.map { it.kind }
    }

    private fun toggle(media: String, enabled: Boolean, who: String = "u-awa") =
        CallMediaTogglePayload(callId = "call-9", participantId = "p-$who", userId = who, mediaType = media, enabled = enabled)

    @Test
    fun `a peer's mic cut and return enter the journal, a re-announce does not`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()

        r.toggles.emit(toggle("audio", enabled = false)); runCurrent()
        r.toggles.emit(toggle("audio", enabled = false)); runCurrent()
        r.toggles.emit(toggle("audio", enabled = true)); runCurrent()

        assertThat(r.kinds).containsExactly(CallCaptureKind.AUDIO_OFF, CallCaptureKind.AUDIO_ON).inOrder()
        assertThat(r.controller.indicators.liveCaptures.map { it.userId }.toSet()).containsExactly("u-awa")
        assertThat(r.controller.indicators.liveCaptures.none { it.isLocal }).isTrue()
        assertThat(r.controller.indicators.audioEnabled).isTrue()
    }

    @Test
    fun `a share re-announced at each arrival is written once, and never lights the chip`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()

        r.toggles.emit(toggle("screen", enabled = true)); runCurrent()
        r.toggles.emit(toggle("screen", enabled = true)); runCurrent()
        r.toggles.emit(toggle("screen", enabled = false)); runCurrent()

        assertThat(r.kinds).containsExactly(CallCaptureKind.SCREEN_SHARE_STARTED, CallCaptureKind.SCREEN_SHARE_STOPPED).inOrder()
        assertThat(r.controller.indicators.screenCapture.isShown).isFalse()
    }

    @Test
    fun `a group member's gesture enters the journal too, and is published`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        r.host.groupRouted = true
        runCurrent()
        val before = r.host.publishes

        r.toggles.emit(toggle("video", enabled = false, who = "u-karim")); runCurrent()

        assertThat(r.kinds).containsExactly(CallCaptureKind.VIDEO_OFF)
        assertThat(r.host.publishes).isGreaterThan(before)
        assertThat(r.controller.indicators.videoEnabled).isTrue()
    }

    @Test
    fun `a toggle for another call or of an unknown medium writes nothing`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()

        r.toggles.emit(toggle("audio", enabled = false).copy(callId = "call-77")); runCurrent()
        r.toggles.emit(toggle("hologram", enabled = false)); runCurrent()

        assertThat(r.kinds).isEmpty()
    }

    @Test
    fun `a peer's screen recording stop is written after its start, never alone`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        fun alert(capturing: Boolean) =
            CallScreenCaptureAlertPayload(callId = "call-9", userId = "u-awa", isCapturing = capturing, kind = "recording")

        r.alerts.emit(alert(capturing = false)); runCurrent()
        r.alerts.emit(alert(capturing = true)); runCurrent()
        r.alerts.emit(alert(capturing = true)); runCurrent()
        r.alerts.emit(alert(capturing = false)); runCurrent()

        assertThat(r.kinds).containsExactly(CallCaptureKind.RECORDING, CallCaptureKind.RECORDING_STOPPED).inOrder()
        assertThat(r.controller.indicators.screenCapture.isShown).isFalse()
    }

    @Test
    fun `my mic and camera enter my journal as mine, on a real transition only`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()

        r.controller.noteMyMedia(CallMediaChannel.AUDIO, enabled = true)
        r.controller.noteMyMedia(CallMediaChannel.AUDIO, enabled = false)
        r.controller.noteMyMedia(CallMediaChannel.AUDIO, enabled = false)
        r.controller.noteMyMedia(CallMediaChannel.VIDEO, enabled = true)

        assertThat(r.kinds).containsExactly(CallCaptureKind.AUDIO_OFF, CallCaptureKind.VIDEO_ON).inOrder()
        assertThat(r.controller.indicators.liveCaptures.all { it.isLocal && it.userId == "me" }).isTrue()
    }

    @Test
    fun `my gesture while the call rings is kept but not written`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        r.host.state = CallState.Ringing(isOutgoing = true)
        runCurrent()

        r.controller.noteMyMedia(CallMediaChannel.AUDIO, enabled = false)
        r.host.state = CallState.Connected
        r.controller.noteMyMedia(CallMediaChannel.AUDIO, enabled = false)

        assertThat(r.kinds).isEmpty()
    }

    @Test
    fun `my screen share enters my journal from the share controller`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()

        r.myShare.emit(false); runCurrent()
        r.myShare.emit(true); runCurrent()
        r.myShare.emit(false); runCurrent()

        assertThat(r.kinds).containsExactly(CallCaptureKind.SCREEN_SHARE_STARTED, CallCaptureKind.SCREEN_SHARE_STOPPED).inOrder()
        assertThat(r.controller.indicators.liveCaptures.all { it.isLocal }).isTrue()
    }

    @Test
    fun `the journal and its states die with the call`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        r.toggles.emit(toggle("audio", enabled = false)); runCurrent()

        r.controller.onTransition(CallState.Idle)
        assertThat(r.kinds).isEmpty()

        r.toggles.emit(toggle("audio", enabled = false)); runCurrent()
        assertThat(r.kinds).containsExactly(CallCaptureKind.AUDIO_OFF)
    }
}
