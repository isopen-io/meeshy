package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallEvent
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.model.call.CallStats
import me.meeshy.sdk.socket.CallSignalManager
import org.junit.After
import org.junit.Before
import org.junit.Test
import timber.log.Timber

/**
 * #24455 — la ligne « décroché → premier média » des deux rôles, preuve exigée par #24181 (p95 < 2 s). L'instant du
 * premier média se lit à la cadence de la sonde (100 ms), jamais à celle de l'échantillonneur de qualité (5 s).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallAnalyticsFirstMediaTest {

    private class FakeHost(override val scope: CoroutineScope, outgoing: Boolean) : CallSessionHost {
        override var callState: CallState = CallState.Idle
        override val config: CallConfig = CallConfig.EMPTY.copy(isOutgoing = outgoing)
        override val callId = "call-1"
        override val selfId = "me"
        override val elapsedSeconds = 0L
        override fun dispatch(event: CallEvent) = Unit
        override fun endOnWire(reason: String?) = Unit
        override fun endMedia() = Unit
        override fun restartMediaIce() = Unit
        override fun publish() = Unit
    }

    private val lines = mutableListOf<String>()
    private val journal = object : Timber.Tree() {
        override fun log(priority: Int, tag: String?, message: String, t: Throwable?) {
            lines += message
        }
    }

    @Before
    fun plant() {
        Timber.plant(journal)
    }

    @After
    fun uproot() {
        Timber.uproot(journal)
    }

    /** Les octets reçus apparaissent à [mediaAtMs] du temps virtuel ; chaque lecture est comptée. */
    private fun TestScope.probeReceivingAt(mediaAtMs: Long, reads: MutableList<Long> = mutableListOf()) =
        StatsCallFirstMediaProbe(
            collector = {
                reads += testScheduler.currentTime
                CallStats(bytesReceived = if (testScheduler.currentTime >= mediaAtMs) 900L else 0L)
            },
            intervalMs = StatsCallFirstMediaProbe.PROBE_INTERVAL_MS,
            budgetMs = StatsCallFirstMediaProbe.PROBE_BUDGET_MS,
        )

    private fun TestScope.controller(host: FakeHost, probe: CallFirstMediaProbe) =
        CallAnalyticsController(
            mockk<CallSignalManager>(relaxed = true),
            object : CallClock { override fun nowMs() = testScheduler.currentTime },
            InMemoryCallQualitySummaryStore(),
            silentAnalyticsSnapshots,
            probe,
        ).apply { attach(host) }

    @Test
    fun `the callee logs answer to first media at the probe precision`() = runTest {
        val controller = controller(FakeHost(backgroundScope, outgoing = false), probeReceivingAt(mediaAtMs = 1_700))

        controller.begin()
        controller.onTransition(CallState.Idle, CallState.Ringing(isOutgoing = false))
        advanceTimeBy(1_000)
        controller.onTransition(CallState.Ringing(false), CallState.Connecting)
        advanceTimeBy(5_000)
        runCurrent()

        assertThat(lines).containsExactly("call-setup: answer->first-media 700ms role=callee at=1700ms")
    }

    @Test
    fun `the caller measures from the peer join, not from the remote answer`() = runTest {
        val controller = controller(FakeHost(backgroundScope, outgoing = true), probeReceivingAt(mediaAtMs = 2_500))

        controller.begin()
        controller.onTransition(CallState.Idle, CallState.Ringing(isOutgoing = true))
        advanceTimeBy(2_000)
        controller.onTransition(CallState.Ringing(true), CallState.Offering)
        advanceTimeBy(300)
        controller.onTransition(CallState.Offering, CallState.Connecting)
        advanceTimeBy(5_000)
        runCurrent()

        assertThat(lines).containsExactly("call-setup: answer->first-media 500ms role=caller at=2500ms")
    }

    @Test
    fun `the probe stops reading once the first media landed`() = runTest {
        val reads = mutableListOf<Long>()
        val controller = controller(FakeHost(backgroundScope, outgoing = false), probeReceivingAt(300, reads))

        controller.begin()
        controller.onTransition(CallState.Ringing(false), CallState.Connecting)
        advanceTimeBy(10_000)
        runCurrent()

        assertThat(reads).containsExactly(0L, 100L, 200L, 300L).inOrder()
    }

    @Test
    fun `a call ended before any media logs nothing and stops the probe`() = runTest {
        val reads = mutableListOf<Long>()
        val controller = controller(FakeHost(backgroundScope, outgoing = false), probeReceivingAt(60_000, reads))

        controller.begin()
        controller.onTransition(CallState.Ringing(false), CallState.Connecting)
        advanceTimeBy(250)
        controller.onTransition(CallState.Connecting, CallState.Ended(CallEndReason.Local))
        val readsAtEnd = reads.size
        advanceTimeBy(10_000)
        runCurrent()

        assertThat(lines).isEmpty()
        assertThat(reads).hasSize(readsAtEnd)
    }

    @Test
    fun `the probe gives up at its budget rather than reading the stats all call long`() = runTest {
        val reads = mutableListOf<Long>()
        val controller = controller(FakeHost(backgroundScope, outgoing = false), probeReceivingAt(Long.MAX_VALUE, reads))

        controller.begin()
        controller.onTransition(CallState.Ringing(false), CallState.Connecting)
        advanceTimeBy(StatsCallFirstMediaProbe.PROBE_BUDGET_MS + 5_000)
        runCurrent()

        assertThat(lines).isEmpty()
        assertThat(reads.last()).isAtMost(StatsCallFirstMediaProbe.PROBE_BUDGET_MS)
    }

    @Test
    fun `without a probe no first media is invented`() = runTest {
        val controller = controller(FakeHost(backgroundScope, outgoing = false), CallFirstMediaProbe.None)

        controller.begin()
        controller.onTransition(CallState.Ringing(false), CallState.Connecting)
        advanceTimeBy(5_000)
        runCurrent()

        assertThat(lines).isEmpty()
    }
}
