package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallEvent
import me.meeshy.sdk.model.call.CallNetworkEdge
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.socket.CallSignalManager
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class CallAnalyticsSetupTimeTest {

    private class FakeHost(override val scope: CoroutineScope) : CallSessionHost {
        override var callState: CallState = CallState.Connecting
        override val config: CallConfig = CallConfig.EMPTY
        override val callId = "call-1"
        override val selfId = "me"
        override val elapsedSeconds = 42L
        override fun dispatch(event: CallEvent) = Unit
        override fun endOnWire(reason: String?) = Unit
        override fun endMedia() = Unit
        override fun restartMediaIce() = Unit
        override fun publish() = Unit
    }

    private class SteppedClock(var wallMs: Long, var monotonicMs: Long) : CallClock {
        override fun nowMs(): Long = wallMs
        override fun elapsedMs(): Long = monotonicMs
    }

    @Test
    fun `setup time is measured on the monotonic clock when the wall clock jumps back an hour`() =
        runTest(UnconfinedTestDispatcher()) {
            val signals: CallSignalManager = mockk(relaxed = true)
            val clock = SteppedClock(wallMs = 1_800_000_000_000L, monotonicMs = 50_000L)
            val host = FakeHost(backgroundScope)
            val controller = CallAnalyticsController(
                signals, clock, InMemoryCallQualitySummaryStore(), silentAnalyticsSnapshots,
            ).apply { attach(host) }

            controller.begin()
            clock.wallMs -= ONE_HOUR_MS
            clock.monotonicMs += 1_500L
            host.callState = CallState.Connected
            controller.onTransition(CallState.Connecting, CallState.Connected)
            host.callState = CallState.Ended(CallEndReason.Local)
            controller.onTransition(CallState.Connected, host.callState)

            val fields = mutableListOf<Map<String, Any>>()
            verify(exactly = 1) { signals.emitAnalytics("call-1", capture(fields)) }
            assertThat(fields.single()["setupTimeMs"]).isEqualTo(1_500L)
        }

    private fun controllerFor(
        host: FakeHost,
        clock: SteppedClock,
        signals: CallSignalManager,
    ) = CallAnalyticsController(signals, clock, InMemoryCallQualitySummaryStore(), silentAnalyticsSnapshots)
        .apply { attach(host) }

    private fun reportOf(signals: CallSignalManager): Map<String, Any> {
        val fields = mutableListOf<Map<String, Any>>()
        verify(exactly = 1) { signals.emitAnalytics("call-1", capture(fields)) }
        return fields.single()
    }

    @Test
    fun `negotiation time starts at the answer, not at the human ringing`() =
        runTest(UnconfinedTestDispatcher()) {
            val signals: CallSignalManager = mockk(relaxed = true)
            val clock = SteppedClock(wallMs = 0L, monotonicMs = 10_000L)
            val host = FakeHost(backgroundScope)
            val controller = controllerFor(host, clock, signals)

            controller.begin()
            clock.monotonicMs += 100
            controller.onTransition(CallState.Idle, CallState.Ringing(isOutgoing = true))
            clock.monotonicMs += 20_000
            controller.onTransition(CallState.Ringing(true), CallState.Offering)
            clock.monotonicMs += 300
            controller.onTransition(CallState.Offering, CallState.Connecting)
            clock.monotonicMs += 600
            controller.onTransition(CallState.Connecting, CallState.Connected)
            controller.onTransition(CallState.Connected, CallState.Ended(CallEndReason.Local))

            val report = reportOf(signals)
            assertThat(report["negotiationTimeMs"]).isEqualTo(900L)
            assertThat(report["setupTimeMs"]).isEqualTo(21_000L)
        }

    @Test
    fun `negotiation time is -1 when the call never left the ringing`() =
        runTest(UnconfinedTestDispatcher()) {
            val signals: CallSignalManager = mockk(relaxed = true)
            val clock = SteppedClock(wallMs = 0L, monotonicMs = 0L)
            val host = FakeHost(backgroundScope)
            val controller = controllerFor(host, clock, signals)

            controller.begin()
            controller.onTransition(CallState.Idle, CallState.Ringing(isOutgoing = false))
            controller.onTransition(CallState.Ringing(false), CallState.Ended(CallEndReason.Missed))

            assertThat(reportOf(signals)["negotiationTimeMs"]).isEqualTo(-1L)
        }

    @Test
    fun `a handoff and a lasting outage are two transitions in the report, as on iOS`() =
        runTest(UnconfinedTestDispatcher()) {
            val signals: CallSignalManager = mockk(relaxed = true)
            val clock = SteppedClock(wallMs = 0L, monotonicMs = 0L)
            val host = FakeHost(backgroundScope)
            val controller = controllerFor(host, clock, signals)

            controller.begin()
            controller.onNetworkEdge(CallNetworkEdge.InterfaceChanged)
            controller.onNetworkEdge(CallNetworkEdge.Lost)
            controller.onNetworkEdge(CallNetworkEdge.Restored)
            controller.onTransition(CallState.Connected, CallState.Ended(CallEndReason.Local))

            assertThat(reportOf(signals)["networkTransitions"]).isEqualTo(2)
        }

    private companion object {
        const val ONE_HOUR_MS = 3_600_000L
    }
}
