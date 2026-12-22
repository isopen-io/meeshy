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
import me.meeshy.sdk.model.call.CallEvent
import me.meeshy.sdk.model.call.CallMediaTogglePayload
import me.meeshy.sdk.model.call.CallParticipantArrival
import me.meeshy.sdk.model.call.CallParticipantLeftPayload
import me.meeshy.sdk.model.call.CallPeerReconnectedPayload
import me.meeshy.sdk.model.call.CallPeerReconnectingPayload
import me.meeshy.sdk.model.call.CallQualityAlertPayload
import me.meeshy.sdk.model.call.CallRules
import me.meeshy.sdk.model.call.CallScreenCaptureAlertPayload
import me.meeshy.sdk.model.call.CallSignalMapper
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.model.call.group.GroupCallArrival
import me.meeshy.sdk.model.socket.SocketEventNames
import me.meeshy.sdk.socket.CallSignalManager
import org.junit.Test

/**
 * #25359 — celui qui est resté dans l'appel lit que l'autre se reconnecte. Le pair se retrouve par `userId` (le
 * `participantId` relayé n'est pas l'identifiant de ligne de `call:participant-left`), l'état se lève à `peer-reconnected`,
 * au départ du pair, à la fin de l'appel, et seul au bout de la grâce serveur si rien ne vient ; une passerelle d'avant #24471
 * ne change rien.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallPeerReconnectionControllerTest {

    private class FakeHost(override val scope: CoroutineScope) : CallSessionHost {
        override val config = CallConfig.EMPTY
        override val callId = "call-9"
        override val selfId = "me"
        override val callState: CallState = CallState.Connected
        override val elapsedSeconds = 65L
        var publishes = 0
        override fun dispatch(event: CallEvent) = Unit
        override fun endOnWire(reason: String?) = Unit
        override fun endMedia() = Unit
        override fun restartMediaIce() = Unit
        override fun publish() { publishes++ }
        override fun routesGroupMediaToggle(toggle: CallMediaTogglePayload): Boolean = false
    }

    private class Rig(scope: TestScope, withSeam: Boolean = true) {
        val signals: CallSignalManager = mockk(relaxed = true)
        val reconnecting = MutableSharedFlow<CallPeerReconnectingPayload>(extraBufferCapacity = 16)
        val reconnected = MutableSharedFlow<CallPeerReconnectedPayload>(extraBufferCapacity = 16)
        val left = MutableSharedFlow<CallParticipantLeftPayload>(extraBufferCapacity = 16)
        val returned = MutableSharedFlow<CallParticipantArrival>(extraBufferCapacity = 16)
        val host = FakeHost(scope.backgroundScope)
        val controller: CallPeerIndicatorsController

        init {
            every { signals.qualityAlerts } returns MutableSharedFlow<CallQualityAlertPayload>()
            every { signals.participantLeft } returns left
            every { signals.screenCaptureAlerts } returns MutableSharedFlow<CallScreenCaptureAlertPayload>()
            every { signals.mediaToggles } returns MutableSharedFlow<CallMediaTogglePayload>()
            val seam = if (withSeam) {
                object : CallPeerReconnectionSignals {
                    override val reconnecting: Flow<CallPeerReconnectingPayload> = this@Rig.reconnecting
                    override val reconnected: Flow<CallPeerReconnectedPayload> = this@Rig.reconnected
                    override val returned: Flow<CallParticipantArrival> = this@Rig.returned
                }
            } else {
                CallPeerReconnectionSignals.None
            }
            controller = CallPeerIndicatorsController(
                signals = signals,
                qualityResetTimer = object : CallQualityResetTimer {
                    override fun countdown(): Flow<Unit> = emptyFlow()
                },
                screenRecordingDetector = object : ScreenRecordingDetector {
                    override val states: Flow<Boolean> = emptyFlow()
                },
                screenshotResetTimer = { emptyFlow() },
                peerReconnection = seam,
            ).also {
                it.attach(host)
                it.onTransition(CallState.Connected)
            }
        }

        val isReconnecting: Boolean get() = controller.indicators.isPeerReconnecting
    }

    private fun reconnecting(user: String? = "u2", callId: String = "call-9") =
        CallPeerReconnectingPayload(callId = callId, participantId = "cp-9", userId = user, attempt = 1)

    @Test
    fun `a peer who loses the network is marked, and published`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        val before = r.host.publishes

        r.reconnecting.emit(reconnecting()); runCurrent()

        assertThat(r.isReconnecting).isTrue()
        assertThat(r.controller.indicators.peerReconnection.isReconnecting("u2")).isTrue()
        assertThat(r.host.publishes).isGreaterThan(before)
    }

    @Test
    fun `peer-reconnected lifts the mark`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        r.reconnecting.emit(reconnecting()); runCurrent()

        r.reconnected.emit(CallPeerReconnectedPayload("call-9", "cp-9", "u2")); runCurrent()

        assertThat(r.isReconnecting).isFalse()
    }

    @Test
    fun `the departure of the peer lifts the mark, found by user id and not by the row id`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        r.reconnecting.emit(reconnecting()); runCurrent()

        r.left.emit(CallParticipantLeftPayload(callId = "call-9", participantId = "row-77", userId = "u3")); runCurrent()
        assertThat(r.isReconnecting).isTrue()

        r.left.emit(CallParticipantLeftPayload(callId = "call-9", participantId = "row-77", userId = "u2")); runCurrent()
        assertThat(r.isReconnecting).isFalse()
    }

    @Test
    fun `a departure frame that names nobody lifts nothing`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        r.reconnecting.emit(reconnecting()); runCurrent()

        r.left.emit(CallParticipantLeftPayload(callId = "call-9", participantId = "cp-9")); runCurrent()

        assertThat(r.isReconnecting).isTrue()
    }

    private fun arrival(user: String, callId: String = "call-9") =
        CallParticipantArrival(callId = callId, arrival = GroupCallArrival(userId = user, displayName = "Awa"))

    @Test
    fun `the peer back through a fresh join, never followed by peer-reconnected, is lifted at once`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        r.reconnecting.emit(reconnecting()); runCurrent()
        testScheduler.advanceTimeBy(10_000L); runCurrent()

        r.returned.emit(arrival("u2")); runCurrent()

        assertThat(r.isReconnecting).isFalse()
    }

    @Test
    fun `a return disarms the grace, which never lifts the peer's next loss`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        r.reconnecting.emit(reconnecting()); runCurrent()
        testScheduler.advanceTimeBy(10_000L); runCurrent()
        r.returned.emit(arrival("u2")); runCurrent()
        testScheduler.advanceTimeBy(90_000L); runCurrent()

        r.reconnecting.emit(reconnecting()); runCurrent()
        testScheduler.advanceTimeBy(30_000L); runCurrent()

        assertThat(r.isReconnecting).isTrue()
    }

    @Test
    fun `the arrival of someone else, or in another call, lifts nothing`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        r.reconnecting.emit(reconnecting()); runCurrent()

        r.returned.emit(arrival("u3")); runCurrent()
        r.returned.emit(arrival("u2", callId = "call-77")); runCurrent()

        assertThat(r.controller.indicators.peerReconnection.reconnecting).containsExactly("u2")
    }

    @Test
    fun `the end of the call lifts the mark`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        r.reconnecting.emit(reconnecting()); runCurrent()

        r.controller.onTransition(CallState.Idle)

        assertThat(r.isReconnecting).isFalse()
    }

    @Test
    fun `the server grace is the rejoin grace fully extended, the heartbeat silence`() {
        assertThat(CallPeerReconnectionGrace.GRACE_MS).isEqualTo(CallRules.HEARTBEAT_TIMEOUT_MS)
    }

    @Test
    fun `the mark lifts by itself at the end of the server grace when nothing comes`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        r.reconnecting.emit(reconnecting()); runCurrent()
        val before = r.host.publishes

        testScheduler.advanceTimeBy(CallPeerReconnectionGrace.GRACE_MS - 1); runCurrent()
        assertThat(r.isReconnecting).isTrue()

        testScheduler.advanceTimeBy(1); runCurrent()
        assertThat(r.isReconnecting).isFalse()
        assertThat(r.host.publishes).isGreaterThan(before)
    }

    @Test
    fun `a new attempt re-arms the grace of that peer`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        r.reconnecting.emit(reconnecting()); runCurrent()
        testScheduler.advanceTimeBy(100_000L); runCurrent()

        r.reconnecting.emit(reconnecting().copy(attempt = 2)); runCurrent()
        testScheduler.advanceTimeBy(CallPeerReconnectionGrace.GRACE_MS - 1); runCurrent()
        assertThat(r.isReconnecting).isTrue()

        testScheduler.advanceTimeBy(1); runCurrent()
        assertThat(r.isReconnecting).isFalse()
    }

    @Test
    fun `the grace of one peer never lifts another`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        r.reconnecting.emit(reconnecting("u2")); runCurrent()
        testScheduler.advanceTimeBy(60_000L); runCurrent()
        r.reconnecting.emit(reconnecting("u3")); runCurrent()

        testScheduler.advanceTimeBy(CallPeerReconnectionGrace.GRACE_MS - 60_000L); runCurrent()

        assertThat(r.controller.indicators.peerReconnection.reconnecting).containsExactly("u3")
    }

    @Test
    fun `a peer back then lost again is not lifted by the grace of their first loss`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        r.reconnecting.emit(reconnecting()); runCurrent()
        testScheduler.advanceTimeBy(10_000L); runCurrent()
        r.reconnected.emit(CallPeerReconnectedPayload("call-9", "cp-9", "u2")); runCurrent()
        testScheduler.advanceTimeBy(90_000L); runCurrent()

        r.reconnecting.emit(reconnecting()); runCurrent()
        testScheduler.advanceTimeBy(30_000L); runCurrent()

        assertThat(r.isReconnecting).isTrue()
    }

    @Test
    fun `a departure disarms the grace, which never lifts the peer's next loss`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        r.reconnecting.emit(reconnecting()); runCurrent()
        testScheduler.advanceTimeBy(10_000L); runCurrent()
        r.left.emit(CallParticipantLeftPayload(callId = "call-9", participantId = "row-77", userId = "u2")); runCurrent()
        testScheduler.advanceTimeBy(90_000L); runCurrent()

        r.reconnecting.emit(reconnecting()); runCurrent()
        testScheduler.advanceTimeBy(30_000L); runCurrent()

        assertThat(r.isReconnecting).isTrue()
    }

    @Test
    fun `the end of the call disarms the grace`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        r.reconnecting.emit(reconnecting()); runCurrent()
        testScheduler.advanceTimeBy(10_000L); runCurrent()
        r.controller.onTransition(CallState.Idle)
        r.controller.onTransition(CallState.Connected)
        testScheduler.advanceTimeBy(90_000L); runCurrent()

        r.reconnecting.emit(reconnecting()); runCurrent()
        testScheduler.advanceTimeBy(30_000L); runCurrent()

        assertThat(r.isReconnecting).isTrue()
    }

    @Test
    fun `a frame that names me marks nobody`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()

        r.reconnecting.emit(reconnecting(user = "me")); runCurrent()

        assertThat(r.isReconnecting).isFalse()
    }

    @Test
    fun `a frame for another call, or without a user, marks nobody`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()

        r.reconnecting.emit(reconnecting(callId = "call-77")); runCurrent()
        r.reconnecting.emit(reconnecting(user = null)); runCurrent()
        r.reconnected.emit(CallPeerReconnectedPayload("call-77", "cp-9", "u2")); runCurrent()

        assertThat(r.isReconnecting).isFalse()
    }

    @Test
    fun `two peers of a group are tracked apart, each lifted on their own return`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        r.reconnecting.emit(reconnecting("u2")); r.reconnecting.emit(reconnecting("u3")); runCurrent()

        r.reconnected.emit(CallPeerReconnectedPayload("call-9", null, "u2")); runCurrent()

        assertThat(r.isReconnecting).isTrue()
        assertThat(r.controller.indicators.peerReconnection.reconnecting).containsExactly("u3")
    }

    @Test
    fun `a repeated attempt does not republish the same state`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        r.reconnecting.emit(reconnecting()); runCurrent()
        val after = r.host.publishes

        r.reconnecting.emit(reconnecting().copy(attempt = 2)); runCurrent()

        assertThat(r.host.publishes).isEqualTo(after)
    }

    @Test
    fun `an older gateway that never sends the event changes nothing`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this, withSeam = false)
        runCurrent()

        assertThat(r.isReconnecting).isFalse()
        assertThat(r.controller.indicators).isEqualTo(PeerIndicators())
    }

    @Test
    fun `the real gateway frames drive the mark end to end through the mapper`() = runTest(StandardTestDispatcher()) {
        val r = Rig(this)
        runCurrent()
        val start = """{"callId":"call-9","participantId":"cp-9","userId":"u2","attempt":3}"""
        val end = """{"callId":"call-9","participantId":"cp-9","userId":"u2"}"""
        assertThat(SocketEventNames.CALL_PEER_RECONNECTING).isEqualTo("call:peer-reconnecting")

        r.reconnecting.emit(checkNotNull(CallSignalMapper.peerReconnecting(start))); runCurrent()
        assertThat(r.isReconnecting).isTrue()
        r.reconnected.emit(checkNotNull(CallSignalMapper.peerReconnected(end))); runCurrent()
        assertThat(r.isReconnecting).isFalse()
    }

    @Test
    fun `the presenter shows the mark on media phases only, apart from my own reconnection`() {
        val connected = CallPresenter.present(CallState.Connected, CallConfig.EMPTY, CallMedia(), peerReconnecting = true)
        assertThat(connected.isPeerReconnecting).isTrue()
        assertThat(connected.status).isEqualTo(CallStatus.CONNECTED)

        val ringing = CallPresenter.present(CallState.Offering, CallConfig.EMPTY, CallMedia(), peerReconnecting = true)
        assertThat(ringing.isPeerReconnecting).isFalse()

        val quiet = CallPresenter.present(CallState.Connected, CallConfig.EMPTY, CallMedia())
        assertThat(quiet.isPeerReconnecting).isFalse()
    }
}
