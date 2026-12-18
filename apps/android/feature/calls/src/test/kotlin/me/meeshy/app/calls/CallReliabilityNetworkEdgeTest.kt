package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.mockk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.NetworkPathSnapshot
import me.meeshy.sdk.model.call.CallEvent
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.network.InMemoryNetworkPathSource
import me.meeshy.sdk.socket.CallSignalManager
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class CallReliabilityNetworkEdgeTest {

    private class FakeHost(override val scope: CoroutineScope) : CallSessionHost {
        override var callState: CallState = CallState.Connected
        override val config: CallConfig = CallConfig.EMPTY
        override val callId = "call-1"
        override val selfId = "me"
        override val elapsedSeconds = 0L
        override fun dispatch(event: CallEvent) = Unit
        override fun endOnWire(reason: String?) = Unit
        override fun endMedia() = Unit
        override fun restartMediaIce() = Unit
        override fun publish() = Unit
    }

    private val wifi = NetworkPathSnapshot(isSatisfied = true, usesWifi = true)
    private val cellular = NetworkPathSnapshot(isSatisfied = true, usesCellular = true)

    @Test
    fun `two edges inside the coalescing window notify the listener once`() = runTest {
        val source = InMemoryNetworkPathSource(wifi)
        val controller = CallReliabilityController(
            mockk<CallSignalManager>(relaxed = true), object : CallClock { override fun nowMs() = 0L }, CallNetworkWatcher(source),
        )
        controller.attach(FakeHost(backgroundScope), mockk(relaxed = true))
        var notified = 0
        controller.observeNetworkEdges { notified++ }
        controller.onTransition(CallState.Connected)
        runCurrent()

        source.simulateOffline()
        runCurrent()
        advanceTimeBy(100)
        source.publish(cellular)
        advanceTimeBy(1_000)
        runCurrent()

        assertThat(notified).isEqualTo(1)
    }
}
