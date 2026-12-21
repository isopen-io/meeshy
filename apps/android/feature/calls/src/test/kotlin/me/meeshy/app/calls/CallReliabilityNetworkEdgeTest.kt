package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.NetworkPathSnapshot
import me.meeshy.sdk.model.call.CallEvent
import me.meeshy.sdk.model.call.CallNetworkEdge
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

    private fun controllerOn(source: InMemoryNetworkPathSource): CallReliabilityController {
        val signals = mockk<CallSignalManager>(relaxed = true)
        every { signals.socketConnected } returns MutableStateFlow(true)
        return CallReliabilityController(signals, object : CallClock { override fun nowMs() = 0L }, CallNetworkWatcher(source))
    }

    @Test
    fun `two edges inside the coalescing window reach the listener once, as the last edge`() = runTest {
        val source = InMemoryNetworkPathSource(wifi)
        val controller = controllerOn(source)
        controller.attach(FakeHost(backgroundScope), mockk(relaxed = true))
        val edges = mutableListOf<CallNetworkEdge>()
        controller.observeNetworkEdges { edges += it }
        controller.onTransition(CallState.Connected)
        runCurrent()

        source.simulateOffline()
        runCurrent()
        advanceTimeBy(100)
        source.publish(cellular)
        advanceTimeBy(1_000)
        runCurrent()

        assertThat(edges).containsExactly(CallNetworkEdge.Restored)
    }

    @Test
    fun `a handoff reaches the listener as an interface edge`() = runTest {
        val source = InMemoryNetworkPathSource(wifi)
        val controller = controllerOn(source)
        controller.attach(FakeHost(backgroundScope), mockk(relaxed = true))
        val edges = mutableListOf<CallNetworkEdge>()
        controller.observeNetworkEdges { edges += it }
        controller.onTransition(CallState.Connected)
        runCurrent()

        source.publish(cellular)
        advanceTimeBy(1_000)
        runCurrent()

        assertThat(edges).containsExactly(CallNetworkEdge.InterfaceChanged)
    }

    @Test
    fun `an absent network raises the lost flag after the coalescing window, and its return clears it`() = runTest {
        val source = InMemoryNetworkPathSource(wifi)
        val controller = controllerOn(source)
        controller.attach(FakeHost(backgroundScope), mockk(relaxed = true))
        controller.onTransition(CallState.Connected)
        runCurrent()
        assertThat(controller.networkLost.value).isFalse()

        source.simulateOffline()
        advanceTimeBy(100)
        assertThat(controller.networkLost.value).isFalse()
        advanceTimeBy(1_000)
        runCurrent()
        assertThat(controller.networkLost.value).isTrue()

        source.publish(wifi)
        advanceTimeBy(1_000)
        runCurrent()
        assertThat(controller.networkLost.value).isFalse()
    }

    @Test
    fun `a micro-cut inside the coalescing window never raises the lost flag`() = runTest {
        val source = InMemoryNetworkPathSource(wifi)
        val controller = controllerOn(source)
        controller.attach(FakeHost(backgroundScope), mockk(relaxed = true))
        controller.onTransition(CallState.Connected)
        runCurrent()

        source.simulateOffline()
        advanceTimeBy(100)
        source.publish(cellular)
        advanceTimeBy(1_000)
        runCurrent()

        assertThat(controller.networkLost.value).isFalse()
    }

    @Test
    fun `a handoff alone leaves the lost flag down`() = runTest {
        val source = InMemoryNetworkPathSource(wifi)
        val controller = controllerOn(source)
        controller.attach(FakeHost(backgroundScope), mockk(relaxed = true))
        controller.onTransition(CallState.Connected)
        runCurrent()

        source.publish(cellular)
        advanceTimeBy(1_000)
        runCurrent()

        assertThat(controller.networkLost.value).isFalse()
    }

    @Test
    fun `a return that lands on another interface inside the coalescing window still clears the lost flag`() = runTest {
        val source = InMemoryNetworkPathSource(wifi)
        val controller = controllerOn(source)
        controller.attach(FakeHost(backgroundScope), mockk(relaxed = true))
        controller.onTransition(CallState.Connected)
        runCurrent()
        source.simulateOffline()
        advanceTimeBy(1_000)
        runCurrent()
        assertThat(controller.networkLost.value).isTrue()

        source.publish(wifi)
        advanceTimeBy(100)
        source.publish(cellular)
        advanceTimeBy(1_000)
        runCurrent()

        assertThat(controller.networkLost.value).isFalse()
    }

    @Test
    fun `the lost flag does not outlive the call`() = runTest {
        val source = InMemoryNetworkPathSource(wifi)
        val controller = controllerOn(source)
        controller.attach(FakeHost(backgroundScope), mockk(relaxed = true))
        controller.onTransition(CallState.Connected)
        runCurrent()
        source.simulateOffline()
        advanceTimeBy(1_000)
        runCurrent()
        assertThat(controller.networkLost.value).isTrue()

        controller.reset()

        assertThat(controller.networkLost.value).isFalse()
    }
}
