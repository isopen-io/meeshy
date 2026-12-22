package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallEvent
import me.meeshy.sdk.model.call.CallFailureReason
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.model.call.CallStateMachine
import me.meeshy.sdk.socket.CallSignalManager
import org.junit.Test

/** L'appelé qui décroche sans offre : 30 s au plus, une seule fin, rien d'armé quand l'offre est déjà là. */
@OptIn(ExperimentalCoroutinesApi::class)
class CallOfferWatchdogTest {
    private val signals: CallSignalManager = mockk(relaxed = true)

    private class Host(override val scope: CoroutineScope) : CallSessionHost {
        override var callState: CallState = CallState.Connecting
        override val config: CallConfig = CallConfig.EMPTY
        override val callId = "call-1"
        override val selfId = "me"
        override val elapsedSeconds = 0L
        override var isResumingCall = false
        val events = mutableListOf<CallEvent>()
        val wireEnds = mutableListOf<String?>()
        var mediaEnds = 0
        var publishes = 0
        override fun dispatch(event: CallEvent) {
            events += event
            callState = CallStateMachine.reduce(callState, event)
        }
        override fun endOnWire(reason: String?) { wireEnds += reason }
        override fun endMedia() { mediaEnds += 1 }
        override fun restartMediaIce() = Unit
        override fun publish() { publishes += 1 }
    }

    private val thirtySeconds = object : CallOfferWatchdog {
        override fun countdown(): Flow<Unit> = flow {
            delay(30_000)
            emit(Unit)
        }
    }

    /** Les fenêtres de liaison demandées, une entrée par armement : `true` pour une reprise. */
    private val connectingWindows = mutableListOf<Boolean>()

    private val recordingConnectingWatchdog = object : CallConnectingWatchdog {
        override fun countdown(): Flow<Unit> = countdown(isResuming = false)
        override fun countdown(isResuming: Boolean): Flow<Unit> {
            connectingWindows += isResuming
            return emptyFlow()
        }
    }

    private fun controller(watchdog: CallOfferWatchdog = thirtySeconds) = CallWatchdogsController(
        signals,
        object : CallHeartbeatTicker { override val beats: Flow<Unit> = emptyFlow() },
        object : CallReconnectBudget { override fun countdown(): Flow<Unit> = emptyFlow() },
        recordingConnectingWatchdog,
        CallRestartBackoff.None,
        watchdog,
    )

    @Test
    fun `an offer that never comes ends the call at 30 seconds, once, on the wire and the media`() = runTest {
        val host = Host(backgroundScope)
        val controller = controller().also { it.attach(host) }

        controller.armOfferWatchdog()
        advanceTimeBy(29_999)
        runCurrent()
        assertThat(host.events).isEmpty()
        assertThat(controller.isAwaitingOffer).isTrue()

        advanceTimeBy(2)
        runCurrent()
        advanceTimeBy(60_000)
        runCurrent()

        assertThat(host.events).hasSize(1)
        assertThat(host.events.single()).isInstanceOf(CallEvent.ConnectionFailed::class.java)
        assertThat(host.callState).isInstanceOf(CallState.Ended::class.java)
        assertThat(host.wireEnds).hasSize(1)
        assertThat(host.mediaEnds).isEqualTo(1)
        assertThat(controller.isAwaitingOffer).isFalse()
    }

    @Test
    fun `an offer that never comes is told as a timed out connection, like iOS call error timeout`() = runTest {
        val host = Host(backgroundScope)
        val controller = controller().also { it.attach(host) }

        controller.armOfferWatchdog()
        advanceTimeBy(30_001)
        runCurrent()

        val reason = (host.callState as CallState.Ended).reason
        assertThat(reason).isInstanceOf(CallEndReason.Failed::class.java)
        assertThat(CallFailureReason.classify((reason as CallEndReason.Failed).message)).isEqualTo(CallFailureReason.ConnectTimedOut)
    }

    @Test
    fun `an offer applied before the bound disarms the timer and nothing ends`() = runTest {
        val host = Host(backgroundScope)
        val controller = controller().also { it.attach(host) }

        controller.armOfferWatchdog()
        advanceTimeBy(5_000)
        controller.onOfferApplied()
        advanceTimeBy(120_000)
        runCurrent()

        assertThat(host.events).isEmpty()
        assertThat(host.wireEnds).isEmpty()
        assertThat(controller.isAwaitingOffer).isFalse()
    }

    @Test
    fun `an offer applied at 7 seconds clears the wait line after it showed`() = runTest {
        val host = Host(backgroundScope)
        val controller = controller().also { it.attach(host) }

        controller.armOfferWatchdog()
        advanceTimeBy(7_000)
        assertThat(controller.isAwaitingOffer).isTrue()
        val before = host.publishes
        controller.onOfferApplied()

        assertThat(controller.isAwaitingOffer).isFalse()
        assertThat(host.publishes).isEqualTo(before + 1)
    }

    @Test
    fun `arming twice does not stack a second timer`() = runTest {
        val host = Host(backgroundScope)
        val controller = controller().also { it.attach(host) }

        controller.armOfferWatchdog()
        advanceTimeBy(10_000)
        controller.armOfferWatchdog()
        advanceTimeBy(20_001)
        runCurrent()

        assertThat(host.events).hasSize(1)
    }

    @Test
    fun `a call that left Connecting drops the timer`() = runTest {
        val host = Host(backgroundScope)
        val controller = controller().also { it.attach(host) }

        controller.armOfferWatchdog()
        host.callState = CallState.Connected
        controller.onTransition(CallState.Connected)
        advanceTimeBy(60_000)
        runCurrent()

        assertThat(host.events).isEmpty()
        assertThat(controller.isAwaitingOffer).isFalse()
    }

    @Test
    fun `outside Connecting arming is inert`() = runTest {
        val host = Host(backgroundScope).also { it.callState = CallState.Ringing(isOutgoing = false) }
        val controller = controller().also { it.attach(host) }

        controller.armOfferWatchdog()

        assertThat(controller.isAwaitingOffer).isFalse()
    }

    @Test
    fun `a resumed call arms no offer timer - its only bound is the resume window (iOS rejoinActiveCall)`() = runTest {
        val host = Host(backgroundScope).also { it.isResumingCall = true }
        val controller = controller().also { it.attach(host) }

        controller.armOfferWatchdog()
        advanceTimeBy(60_000)
        runCurrent()

        assertThat(controller.isAwaitingOffer).isFalse()
        assertThat(host.events).isEmpty()
        assertThat(host.wireEnds).isEmpty()
    }

    @Test
    fun `the connect window of a resumed call is the resume window, an ordinary one stays ordinary`() = runTest {
        val resumed = Host(backgroundScope).also { it.isResumingCall = true }
        controller().also { it.attach(resumed) }.onTransition(CallState.Connecting)
        val fresh = Host(backgroundScope)
        controller().also { it.attach(fresh) }.onTransition(CallState.Connecting)
        runCurrent()

        assertThat(connectingWindows).containsExactly(true, false).inOrder()
    }

    @Test
    fun `a new call resets a pending timer`() = runTest {
        val host = Host(backgroundScope)
        val controller = controller().also { it.attach(host) }

        controller.armOfferWatchdog()
        controller.reset()
        advanceTimeBy(60_000)
        runCurrent()

        assertThat(host.events).isEmpty()
    }
}
