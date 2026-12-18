package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.call.RingIceServers
import me.meeshy.sdk.model.call.CallEvent
import me.meeshy.sdk.model.call.CallJoinResult
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.model.call.CallStateMachine
import me.meeshy.sdk.model.call.SocketIceServer
import me.meeshy.sdk.socket.CallSignalManager
import org.junit.Test

/** La sonnerie entrante préchauffe le pair et rejoint la salle : accusé 6 s, un nouvel essai, rien d'autre ne part. */
@OptIn(ExperimentalCoroutinesApi::class)
class CallRingWarmupControllerTest {
    private val signals: CallSignalManager = mockk(relaxed = true)
    private val ringIce = RingIceServers()
    private val relay = SocketIceServer(urls = listOf("turn:ring"), username = "u", credential = "p")
    private val ackRelay = SocketIceServer(urls = listOf("turn:ack"), username = "u2", credential = "p2")

    private class Host(override val scope: CoroutineScope) : CallSessionHost {
        override var callState: CallState = CallState.Ringing(isOutgoing = false)
        override val config: CallConfig = CallConfig.EMPTY
        override val callId = "call-1"
        override val selfId = "me"
        override val elapsedSeconds = 0L
        override fun dispatch(event: CallEvent) {
            callState = CallStateMachine.reduce(callState, event)
        }
        override fun endOnWire(reason: String?) = Unit
        override fun endMedia() = Unit
        override fun restartMediaIce() = Unit
        override fun publish() = Unit
    }

    private class FakePair(var opens: Boolean = true) : CallWarmPair {
        var warmed: List<List<SocketIceServer>> = emptyList()
        var refreshed: List<List<SocketIceServer>> = emptyList()
        override fun warmIncoming(
            scope: CoroutineScope,
            callId: String,
            servedIceServers: List<SocketIceServer>,
            peerId: String,
            selfId: String,
        ): Boolean {
            warmed = warmed + listOf(servedIceServers)
            return opens
        }

        override fun refreshWarmIceServers(iceServers: List<SocketIceServer>) {
            refreshed = refreshed + listOf(iceServers)
        }
    }

    private val incoming = CallConfig(peerId = "ada", peerName = "Ada", isVideo = true, isOutgoing = false, conversationId = "c", callId = "call-1")

    private fun rig(scope: CoroutineScope, pair: FakePair = FakePair()): Triple<CallRingWarmupController, Host, FakePair> {
        val host = Host(scope)
        val controller = CallRingWarmupController(signals, ringIce).also { it.attach(host, pair) }
        return Triple(controller, host, pair)
    }

    @Test
    fun `a ringing call opens the pair with the relays it was rung with, then joins the room`() = runTest {
        ringIce.remember("call-1", listOf(relay))
        coEvery { signals.emitRingJoinAwaitingAck("call-1") } returns CallJoinResult.Success(listOf(ackRelay))
        val (controller, _, pair) = rig(backgroundScope)

        controller.onIncomingRing(incoming, "me")
        runCurrent()

        assertThat(pair.warmed).containsExactly(listOf(relay))
        assertThat(controller.joinedServers("call-1")).containsExactly(ackRelay)
        assertThat(controller.joinedAtRing("call-1")).isTrue()
        assertThat(pair.refreshed).containsExactly(listOf(ackRelay))
        coVerify(exactly = 1) { signals.emitRingJoinAwaitingAck("call-1") }
    }

    @Test
    fun `an ack without relays still counts as joined and refreshes nothing for an older gateway`() = runTest {
        coEvery { signals.emitRingJoinAwaitingAck("call-1") } returns CallJoinResult.Success(emptyList())
        val (controller, _, _) = rig(backgroundScope)

        controller.onIncomingRing(incoming, "me")
        runCurrent()

        assertThat(controller.joinedServers("call-1")).isEmpty()
        assertThat(controller.joinedAtRing("call-1")).isTrue()
    }

    @Test
    fun `a lost ack is retried once and the second ack joins`() = runTest {
        coEvery { signals.emitRingJoinAwaitingAck("call-1") } returnsMany listOf(
            CallJoinResult.Failure("no join ack"), CallJoinResult.Success(emptyList()),
        )
        val (controller, _, _) = rig(backgroundScope)

        controller.onIncomingRing(incoming, "me")
        runCurrent()

        coVerify(exactly = 2) { signals.emitRingJoinAwaitingAck("call-1") }
        assertThat(controller.joinedAtRing("call-1")).isTrue()
    }

    @Test
    fun `two lost acks stop at one retry and the answer will join again`() = runTest {
        coEvery { signals.emitRingJoinAwaitingAck("call-1") } returns CallJoinResult.Failure("no join ack")
        val (controller, host, _) = rig(backgroundScope)

        controller.onIncomingRing(incoming, "me")
        runCurrent()

        coVerify(exactly = 2) { signals.emitRingJoinAwaitingAck("call-1") }
        assertThat(controller.joinedServers("call-1")).isNull()
        assertThat(controller.joinedAtRing("call-1")).isFalse()
        assertThat(host.callState).isEqualTo(CallState.Ringing(isOutgoing = false))
    }

    @Test
    fun `a pair that cannot open joins nothing, the answer opens its own as before`() = runTest {
        val (controller, _, _) = rig(backgroundScope, FakePair(opens = false))

        controller.onIncomingRing(incoming, "me")
        runCurrent()

        coVerify(exactly = 0) { signals.emitRingJoinAwaitingAck(any()) }
        assertThat(controller.joinedServers("call-1")).isNull()
    }

    @Test
    fun `a call without an id is not warmed`() = runTest {
        val (controller, _, pair) = rig(backgroundScope)

        controller.onIncomingRing(incoming.copy(callId = ""), "me")
        runCurrent()

        assertThat(pair.warmed).isEmpty()
    }

    @Test
    fun `an outgoing call is never warmed`() = runTest {
        val (controller, _, pair) = rig(backgroundScope)

        controller.onIncomingRing(incoming.copy(isOutgoing = true), "me")
        runCurrent()

        assertThat(pair.warmed).isEmpty()
    }

    @Test
    fun `an ended call forgets its ring join`() = runTest {
        coEvery { signals.emitRingJoinAwaitingAck("call-1") } returns CallJoinResult.Success(emptyList())
        val (controller, _, _) = rig(backgroundScope)
        controller.onIncomingRing(incoming, "me")
        runCurrent()

        controller.onTransition(CallState.Ended(me.meeshy.sdk.model.call.CallEndReason.Remote))

        assertThat(controller.joinedServers("call-1")).isNull()
    }

    @Test
    fun `a join of another call is not this call's`() = runTest {
        coEvery { signals.emitRingJoinAwaitingAck("call-1") } returns CallJoinResult.Success(emptyList())
        val (controller, _, _) = rig(backgroundScope)
        controller.onIncomingRing(incoming, "me")
        runCurrent()

        assertThat(controller.joinedServers("call-2")).isNull()
    }

    @Test
    fun `the answer hands over the joined relays and lifts the ring marker with a join without it`() = runTest {
        coEvery { signals.emitRingJoinAwaitingAck("call-1") } returns CallJoinResult.Success(listOf(ackRelay))
        val (controller, _, _) = rig(backgroundScope)
        controller.onIncomingRing(incoming, "me")
        runCurrent()

        assertThat(controller.onAnswered("call-1")).containsExactly(ackRelay)
        verify(exactly = 1) { signals.emitJoin("call-1") }
    }

    @Test
    fun `an answer before the ring join took its ack stops it and leaves the join to the ordinary path`() = runTest {
        coEvery { signals.emitRingJoinAwaitingAck("call-1") } coAnswers { kotlinx.coroutines.awaitCancellation() }
        val (controller, _, pair) = rig(backgroundScope)
        controller.onIncomingRing(incoming, "me")
        runCurrent()

        assertThat(controller.onAnswered("call-1")).isNull()
        runCurrent()

        verify(exactly = 0) { signals.emitJoin(any()) }
        assertThat(pair.refreshed).isEmpty()
        coVerify(exactly = 1) { signals.emitRingJoinAwaitingAck("call-1") }
    }

    @Test
    fun `an answer to another call takes nothing from this ring`() = runTest {
        coEvery { signals.emitRingJoinAwaitingAck("call-1") } returns CallJoinResult.Success(emptyList())
        val (controller, _, _) = rig(backgroundScope)
        controller.onIncomingRing(incoming, "me")
        runCurrent()

        assertThat(controller.onAnswered("call-2")).isNull()
        verify(exactly = 0) { signals.emitJoin(any()) }
    }
}
