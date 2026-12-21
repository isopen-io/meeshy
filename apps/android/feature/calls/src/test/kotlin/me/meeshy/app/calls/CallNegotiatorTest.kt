package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.coVerifyOrder
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.call.WebRtcEngine
import me.meeshy.sdk.model.call.CallSignalEnvelope
import me.meeshy.sdk.model.call.CallSignalPayload
import me.meeshy.sdk.socket.CallSignalManager
import org.junit.Test
import org.webrtc.IceCandidate
import org.webrtc.SessionDescription

/** La négociation d'un appel : collisions, époque, rejeux (miroir de iOS `CallManager+Negotiation`). */
@OptIn(ExperimentalCoroutinesApi::class)
class CallNegotiatorTest {
    private class Harness(self: String, peer: String, isCaller: Boolean, scope: CoroutineScope) {
        val incoming = MutableSharedFlow<CallSignalEnvelope>(extraBufferCapacity = 16)
        val engine: WebRtcEngine = mockk(relaxed = true) {
            every { localIceCandidates } returns MutableSharedFlow<IceCandidate>()
            every { renegotiationRequests } returns MutableSharedFlow<Unit>()
            coEvery { createOffer() } returns SessionDescription(SessionDescription.Type.OFFER, "v=0 local-offer")
            coEvery { createAnswer() } returns SessionDescription(SessionDescription.Type.ANSWER, "v=0 local-answer")
        }
        val signals: CallSignalManager = mockk(relaxed = true) {
            every { incomingSignals } returns incoming
            coEvery { emitOfferAcked(any(), any(), any(), any(), any()) } returns true
            coEvery { emitAnswerAcked(any(), any(), any(), any(), any()) } returns true
        }
        val negotiator = CallNegotiator(engine, signals).also {
            it.begin("c1", peer, self, isCaller)
            it.observe(scope)
        }

        fun remote(type: String, generation: Int?, sdp: String? = "v=0 remote", from: String = "peer") = CallSignalEnvelope(
            "c1", CallSignalPayload(type = type, sdp = sdp, from = from, to = "me", negotiationId = generation),
        )
    }

    private fun TestScope.callScope() = CoroutineScope(UnconfinedTestDispatcher(testScheduler) + SupervisorJob())

    @Test
    fun `an impolite peer ignores an incoming offer that collides with its own`() = runTest {
        val cs = callScope()
        val h = Harness(self = "b", peer = "a", isCaller = true, scope = cs)
        h.negotiator.onParticipantJoined(cs, "a")

        h.incoming.emit(h.remote("offer", 0))

        coVerify(exactly = 0) { h.engine.setRemoteDescription(any()) }
        coVerify(exactly = 0) { h.signals.emitAnswerAcked(any(), any(), any(), any(), any()) }
        cs.cancel()
    }

    @Test
    fun `a polite peer rolls its offer back then answers the colliding one`() = runTest {
        val cs = callScope()
        val h = Harness(self = "a", peer = "b", isCaller = true, scope = cs)
        h.negotiator.onParticipantJoined(cs, "b")

        h.incoming.emit(h.remote("offer", 0))

        coVerify(exactly = 1) { h.engine.setLocalDescription(match { it.type == SessionDescription.Type.ROLLBACK }) }
        coVerify(exactly = 1) { h.engine.setRemoteDescription(match { it.description == "v=0 remote" }) }
        coVerify(exactly = 1) { h.signals.emitAnswerAcked("c1", "v=0 local-answer", any(), any(), any()) }
        cs.cancel()
    }

    @Test
    fun `an exact replay of an answered offer gets the same answer without renegotiating`() = runTest {
        val cs = callScope()
        val h = Harness(self = "me", peer = "peer", isCaller = false, scope = cs)

        h.incoming.emit(h.remote("offer", 2))
        h.incoming.emit(h.remote("offer", 2))

        coVerify(exactly = 1) { h.engine.setRemoteDescription(any()) }
        coVerify(exactly = 1) { h.engine.createAnswer() }
        coVerify(exactly = 2) { h.signals.emitAnswerAcked("c1", "v=0 local-answer", any(), any(), 2) }
        cs.cancel()
    }

    @Test
    fun `a signal of a lower epoch is dropped without touching the engine`() = runTest {
        val cs = callScope()
        val h = Harness(self = "me", peer = "peer", isCaller = false, scope = cs)
        h.incoming.emit(h.remote("answer", 5))

        h.incoming.emit(h.remote("answer", 3, sdp = "v=0 stale"))

        coVerify(exactly = 0) { h.engine.setRemoteDescription(match { it.description == "v=0 stale" }) }
        cs.cancel()
    }

    @Test
    fun `the first offer of a returning peer on a fresh link converges`() = runTest {
        val cs = callScope()
        val h = Harness(self = "me", peer = "peer", isCaller = false, scope = cs)
        h.incoming.emit(h.remote("offer", 6, sdp = "v=0 old-link"))

        h.incoming.emit(h.remote("offer", 1, sdp = "v=0 new-link"))

        coVerify(exactly = 1) { h.engine.setRemoteDescription(match { it.description == "v=0 new-link" }) }
        cs.cancel()
    }

    @Test
    fun `a lost offer is resent three times with the same epoch then stops`() = runTest {
        val cs = callScope()
        val h = Harness(self = "me", peer = "peer", isCaller = true, scope = cs)
        coEvery { h.signals.emitOfferAcked(any(), any(), any(), any(), any()) } returns false

        h.negotiator.onParticipantJoined(cs, "peer")
        testScheduler.advanceTimeBy(10_000)

        coVerify(exactly = 3) { h.signals.emitOfferAcked("c1", "v=0 local-offer", "peer", "me", 0) }
        cs.cancel()
    }

    @Test
    fun `an acknowledged offer is not resent`() = runTest {
        val cs = callScope()
        val h = Harness(self = "me", peer = "peer", isCaller = true, scope = cs)

        h.negotiator.onParticipantJoined(cs, "peer")
        testScheduler.advanceTimeBy(10_000)

        coVerify(exactly = 1) { h.signals.emitOfferAcked(any(), any(), any(), any(), any()) }
        cs.cancel()
    }

    @Test
    fun `the end of the call cancels the resends`() = runTest {
        val cs = callScope()
        val h = Harness(self = "me", peer = "peer", isCaller = true, scope = cs)
        coEvery { h.signals.emitOfferAcked(any(), any(), any(), any(), any()) } returns false
        h.negotiator.onParticipantJoined(cs, "peer")

        h.negotiator.release()
        testScheduler.advanceTimeBy(10_000)

        coVerify(exactly = 1) { h.signals.emitOfferAcked(any(), any(), any(), any(), any()) }
        cs.cancel()
    }

    @Test
    fun `the remote answer stops the offer resends`() = runTest {
        val cs = callScope()
        val h = Harness(self = "me", peer = "peer", isCaller = true, scope = cs)
        coEvery { h.signals.emitOfferAcked(any(), any(), any(), any(), any()) } returns false
        h.negotiator.onParticipantJoined(cs, "peer")

        h.incoming.emit(h.remote("answer", 0))
        testScheduler.advanceTimeBy(10_000)

        coVerify(exactly = 1) { h.signals.emitOfferAcked(any(), any(), any(), any(), any()) }
        cs.cancel()
    }

    @Test
    fun `a lost answer is resent up to four times with the same epoch`() = runTest {
        val cs = callScope()
        val h = Harness(self = "me", peer = "peer", isCaller = false, scope = cs)
        coEvery { h.signals.emitAnswerAcked(any(), any(), any(), any(), any()) } returns false

        h.incoming.emit(h.remote("offer", 2))
        testScheduler.advanceTimeBy(10_000)

        coVerify(exactly = 4) { h.signals.emitAnswerAcked("c1", "v=0 local-answer", "peer", "me", 2) }
        cs.cancel()
    }

    @Test
    fun `a new epoch stops the resends of the previous offer`() = runTest {
        val cs = callScope()
        val h = Harness(self = "me", peer = "peer", isCaller = true, scope = cs)
        coEvery { h.signals.emitOfferAcked(any(), any(), any(), any(), 0) } returns false
        h.negotiator.onParticipantJoined(cs, "peer")

        h.negotiator.restartIce(cs)
        testScheduler.advanceTimeBy(10_000)

        coVerify(exactly = 1) { h.signals.emitOfferAcked("c1", any(), any(), any(), 0) }
        coVerify(exactly = 1) { h.signals.emitOfferAcked("c1", any(), any(), any(), 1) }
        cs.cancel()
    }

    @Test
    fun `a callee that detected the outage re-offers with the next epoch`() = runTest {
        val cs = callScope()
        val h = Harness(self = "me", peer = "peer", isCaller = false, scope = cs)
        h.incoming.emit(h.remote("offer", 0))

        h.negotiator.restartIce(cs)

        coVerify(exactly = 1) { h.engine.restartIce() }
        coVerify(exactly = 1) { h.signals.emitOfferAcked("c1", "v=0 local-offer", any(), any(), 1) }
        cs.cancel()
    }

    @Test
    fun `a callee still waiting for the first offer does not re-offer`() = runTest {
        val cs = callScope()
        val h = Harness(self = "me", peer = "peer", isCaller = false, scope = cs)

        h.negotiator.restartIce(cs)

        coVerify(exactly = 0) { h.signals.emitOfferAcked(any(), any(), any(), any(), any()) }
        cs.cancel()
    }

    /**
     * Les deux côtés voient la même coupure et relancent ensemble : chacun ouvre la MÊME époque suivante (1), avec
     * un SDP neuf — un SDP identique à l'offre déjà répondue serait un rejeu, pas une collision. Le rôle se lit sur
     * l'expéditeur réel de l'offre, adopté comme pair à la première offre.
     */
    @Test
    fun `a callee restart colliding with the caller's is rolled back by the polite side`() = runTest {
        val cs = callScope()
        val h = Harness(self = "a", peer = "b", isCaller = false, scope = cs)
        h.incoming.emit(h.remote("offer", 0, from = "b"))
        h.negotiator.restartIce(cs)

        h.incoming.emit(h.remote("offer", 1, sdp = "v=0 remote-restart", from = "b"))

        coVerify(exactly = 1) { h.engine.setLocalDescription(match { it.type == SessionDescription.Type.ROLLBACK }) }
        coVerify(exactly = 1) { h.signals.emitAnswerAcked("c1", "v=0 local-answer", any(), any(), 1) }
        cs.cancel()
    }

    @Test
    fun `a callee restart colliding with the caller's is ignored by the impolite side`() = runTest {
        val cs = callScope()
        val h = Harness(self = "b", peer = "a", isCaller = false, scope = cs)
        h.incoming.emit(h.remote("offer", 0, from = "a"))
        h.negotiator.restartIce(cs)

        h.incoming.emit(h.remote("offer", 1, sdp = "v=0 remote-restart", from = "a"))

        coVerify(exactly = 0) { h.engine.setLocalDescription(match { it.type == SessionDescription.Type.ROLLBACK }) }
        coVerify(exactly = 0) { h.signals.emitAnswerAcked(any(), any(), any(), any(), 1) }
        coVerify(exactly = 1) { h.signals.emitAnswerAcked(any(), any(), any(), any(), any()) }
        cs.cancel()
    }

    @Test
    fun `an answer superseded by a newer epoch is not resent`() = runTest {
        val cs = callScope()
        val h = Harness(self = "me", peer = "peer", isCaller = false, scope = cs)
        coEvery { h.signals.emitAnswerAcked(any(), any(), any(), any(), any()) } returns false
        h.incoming.emit(h.remote("offer", 2))

        h.incoming.emit(
            CallSignalEnvelope(
                "c1",
                CallSignalPayload(type = "ice-candidate", candidate = "candidate:1", sdpMid = "0", sdpMLineIndex = 0, from = "peer", to = "me", negotiationId = 3),
            ),
        )
        testScheduler.advanceTimeBy(10_000)

        coVerify(exactly = 1) { h.signals.emitAnswerAcked("c1", any(), any(), any(), 2) }
        cs.cancel()
    }

    // --- Sonnerie préchauffée : l'offre est retenue, jamais répondue avant le décroché ---

    private fun TestScope.ringingHarness(scope: CoroutineScope) = Harness(self = "me", peer = "peer", isCaller = false, scope = scope).also {
        it.negotiator.beginRinging("c1", "peer", "me")
    }

    @Test
    fun `an offer received while ringing is kept and nothing is answered or sent`() = runTest {
        val cs = callScope()
        val h = ringingHarness(cs)

        h.incoming.emit(h.remote("offer", 1))

        assertThat(h.negotiator.hasBufferedOffer).isTrue()
        coVerify(exactly = 0) { h.engine.setRemoteDescription(any()) }
        coVerify(exactly = 0) { h.engine.createAnswer() }
        coVerify(exactly = 0) { h.signals.emitAnswerAcked(any(), any(), any(), any(), any()) }
        cs.cancel()
    }

    @Test
    fun `the answer picks the kept offer up at once, in a single round trip`() = runTest {
        val cs = callScope()
        val h = ringingHarness(cs)
        h.incoming.emit(h.remote("offer", 1))

        val answered = h.negotiator.answerHeldSignals()

        assertThat(answered).isTrue()
        assertThat(h.negotiator.hasBufferedOffer).isFalse()
        coVerify(exactly = 1) { h.engine.setRemoteDescription(match { it.description == "v=0 remote" }) }
        coVerify(exactly = 1) { h.signals.emitAnswerAcked("c1", "v=0 local-answer", "peer", "me", 1) }
        cs.cancel()
    }

    @Test
    fun `an offer that arrives after the answer is answered as it comes`() = runTest {
        val cs = callScope()
        val h = ringingHarness(cs)

        assertThat(h.negotiator.answerHeldSignals()).isFalse()
        h.incoming.emit(h.remote("offer", 1))

        coVerify(exactly = 1) { h.signals.emitAnswerAcked("c1", "v=0 local-answer", "peer", "me", 1) }
        cs.cancel()
    }

    @Test
    fun `every signal received while ringing is kept and replayed in order at the answer`() = runTest {
        val cs = callScope()
        val h = ringingHarness(cs)
        h.incoming.emit(h.remote("offer", 1))
        h.incoming.emit(
            CallSignalEnvelope(
                "c1",
                CallSignalPayload(
                    type = "ice-candidate", candidate = "candidate:1", sdpMLineIndex = 0, sdpMid = "0",
                    from = "peer", to = "me", negotiationId = 1,
                ),
            ),
        )
        coVerify(exactly = 0) { h.engine.addIceCandidate(any()) }

        h.negotiator.answerHeldSignals()

        coVerifyOrder {
            h.engine.setRemoteDescription(match { it.description == "v=0 remote" })
            h.engine.createAnswer()
            h.engine.addIceCandidate(any())
        }
        cs.cancel()
    }

    @Test
    fun `releasing the ring forgets the kept offer`() = runTest {
        val cs = callScope()
        val h = ringingHarness(cs)
        h.incoming.emit(h.remote("offer", 1))

        h.negotiator.release()

        assertThat(h.negotiator.hasBufferedOffer).isFalse()
        assertThat(h.negotiator.answerHeldSignals()).isFalse()
        cs.cancel()
    }
}
