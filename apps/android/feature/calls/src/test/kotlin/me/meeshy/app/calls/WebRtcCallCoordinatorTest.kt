package me.meeshy.app.calls

import android.content.Context
import android.media.AudioManager
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.call.CallQualityStatsFeed
import me.meeshy.sdk.call.WebRtcEngine
import me.meeshy.sdk.model.call.CallParticipantLeftPayload
import me.meeshy.sdk.model.call.CallQualityTick
import me.meeshy.sdk.model.call.CallPreviewIce
import me.meeshy.sdk.model.call.CallSignalEnvelope
import me.meeshy.sdk.model.call.CallSignalPayload
import me.meeshy.sdk.model.call.SocketIceServer
import me.meeshy.sdk.socket.CallSignalManager
import org.junit.Before
import org.junit.Test
import org.webrtc.IceCandidate
import org.webrtc.PeerConnection.IceConnectionState
import org.webrtc.PeerConnection.PeerConnectionState
import org.webrtc.SessionDescription

/**
 * Behavioural spec de la politique de reconnexion mid-call du coordinateur —
 * le maillon résilience réseau qui manquait (un handoff WiFi→LTE figeait le
 * média Android pour toujours, l'appel restant « actif » côté serveur) :
 *
 *  - DISCONNECTED mid-call = souffle débouncé 3,5 s (iOS) : guéri avant l'échéance, rien ne part ; sinon FSM
 *    Reconnecting + `call:reconnecting` + restart ICE à l'échéance.
 *  - FAILED mid-call = stall + restart ICE ; l'APPELANT INITIAL seul renégocie
 *    (offre fraîche, negotiationId incrémenté) — anti-glare.
 *  - Retour CONNECTED après un stall = `call:reconnected` + MediaConnected.
 *  - L'ICE pré-connexion (checking initial) n'est jamais un stall — c'est la
 *    phase Connecting de la FSM.
 *
 * L'engine et la signalisation sont mockés ; les transitions ICE sont pilotées
 * par un StateFlow — aucun natif WebRTC n'est exécuté.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class WebRtcCallCoordinatorTest {

    private val iceState = MutableStateFlow(IceConnectionState.NEW)
    private val peerState = MutableStateFlow(PeerConnectionState.NEW)
    private val localCandidates = MutableSharedFlow<IceCandidate>(extraBufferCapacity = 8)
    private val incomingSignals = MutableSharedFlow<CallSignalEnvelope>(extraBufferCapacity = 8)
    private val renegotiations = MutableSharedFlow<Unit>(extraBufferCapacity = 8)

    private val engine: WebRtcEngine = mockk(relaxed = true) {
        every { iceConnectionState } returns iceState
        every { peerConnectionState } returns peerState
        every { localIceCandidates } returns localCandidates
        every { dataChannelMessages } returns MutableSharedFlow()
        every { renegotiationRequests } returns renegotiations
        coEvery { createOffer() } returns SessionDescription(SessionDescription.Type.OFFER, "v=0-restart")
        coEvery { createAnswer() } returns SessionDescription(SessionDescription.Type.ANSWER, "v=0-answer")
        coEvery { setLocalDescription(any()) } returns Unit
    }

    private val signals: CallSignalManager = mockk(relaxed = true) {
        coEvery { emitOfferAcked(any(), any(), any(), any(), any()) } returns true
        coEvery { emitAnswerAcked(any(), any(), any(), any(), any()) } returns true
        every { incomingSignals } returns this@WebRtcCallCoordinatorTest.incomingSignals
    }

    private val audioManager: AudioManager = mockk(relaxed = true)
    private val context: Context = mockk(relaxed = true) {
        every { getSystemService(Context.AUDIO_SERVICE) } returns audioManager
    }

    private var connectedCount = 0
    private var stalledCount = 0

    private lateinit var coordinator: WebRtcCallCoordinator

    @Before
    fun setUp() {
        coordinator = WebRtcCallCoordinator(engine, signals, context, GroupCallNameSource.NONE)
    }

    private fun CoroutineScope.startAsCaller(isVideo: Boolean = false) = coordinator.startOutgoing(
        this, "call-9", emptyList(), peerId = "peer", selfId = "me", isVideo = isVideo,
        onMediaConnected = { connectedCount += 1 },
        onMediaStalled = { stalledCount += 1 },
    )

    private fun CoroutineScope.startAsCallee() = coordinator.startIncoming(
        this, "call-9", emptyList(), peerId = "peer", selfId = "me", isVideo = false,
        onMediaConnected = { connectedCount += 1 },
        onMediaStalled = { stalledCount += 1 },
    )

    private fun remoteSignal(
        type: String,
        negotiationId: Int? = null,
        sdp: String? = null,
        candidate: String? = null,
    ) = CallSignalEnvelope(
        callId = "call-9",
        signal = CallSignalPayload(
            type = type,
            sdp = sdp,
            candidate = candidate,
            sdpMLineIndex = if (candidate != null) 0 else null,
            sdpMid = if (candidate != null) "0" else null,
            from = "peer",
            to = "me",
            negotiationId = negotiationId,
        ),
    )

    @Test
    fun `a call opened without served servers falls back on the default STUN, never on an empty list`() = runTest(UnconfinedTestDispatcher()) {
        startAsCaller()

        verify(exactly = 1) { engine.createConnection(CallPreviewIce.DEFAULT_SERVERS, any()) }
        coordinator.end()
    }

    @Test
    fun `a call opened with served servers keeps them as they are`() = runTest(UnconfinedTestDispatcher()) {
        val turn = listOf(SocketIceServer(urls = listOf("turn:relay"), username = "u", credential = "p"))
        coordinator.startIncoming(
            this, "call-9", turn, peerId = "peer", selfId = "me", isVideo = false,
            onMediaConnected = {}, onMediaStalled = {},
        )

        verify(exactly = 1) { engine.createConnection(turn, any()) }
        coordinator.end()
    }

    @Test
    fun `the first CONNECTED reports media up exactly once`() = runTest(UnconfinedTestDispatcher()) {
        startAsCaller()

        peerState.value = PeerConnectionState.CONNECTED

        assertThat(connectedCount).isEqualTo(1)
        verify(exactly = 0) { signals.emitReconnected(any(), any()) }
        coordinator.end()
    }

    @Test
    fun `a pre-connection wobble is never a stall`() = runTest(UnconfinedTestDispatcher()) {
        startAsCaller()

        peerState.value = PeerConnectionState.CONNECTING
        peerState.value = PeerConnectionState.DISCONNECTED

        assertThat(stalledCount).isEqualTo(0)
        verify(exactly = 0) { signals.emitReconnecting(any(), any(), any()) }
        coordinator.end()
    }

    @Test
    fun `a 2 s drop that heals alone signals nothing and consumes no attempt`() = runTest(UnconfinedTestDispatcher()) {
        startAsCaller()
        peerState.value = PeerConnectionState.CONNECTED

        peerState.value = PeerConnectionState.DISCONNECTED
        advanceTimeBy(2_000)
        peerState.value = PeerConnectionState.CONNECTED
        advanceTimeBy(10_000)

        assertThat(stalledCount).isEqualTo(0)
        assertThat(connectedCount).isEqualTo(1)
        verify(exactly = 0) { signals.emitReconnecting(any(), any(), any()) }
        verify(exactly = 0) { signals.emitReconnected(any(), any()) }
        verify(exactly = 0) { engine.restartIce() }
        coordinator.end()
    }

    @Test
    fun `a 4 s drop is one cycle and one ICE restart at the 3_5 s deadline`() = runTest(UnconfinedTestDispatcher()) {
        startAsCaller()
        peerState.value = PeerConnectionState.CONNECTED

        peerState.value = PeerConnectionState.DISCONNECTED
        advanceTimeBy(3_400)
        assertThat(stalledCount).isEqualTo(0)
        advanceTimeBy(200)
        runCurrent()

        assertThat(stalledCount).isEqualTo(1)
        verify(exactly = 1) { signals.emitReconnecting("call-9", "me", attempt = 1) }
        verify(exactly = 1) { engine.restartIce() }
        coordinator.end()
    }

    @Test
    fun `a FAILED stalls and restarts immediately, without waiting for the debounce`() =
        runTest(UnconfinedTestDispatcher()) {
            startAsCaller()
            peerState.value = PeerConnectionState.CONNECTED

            peerState.value = PeerConnectionState.FAILED

            assertThat(stalledCount).isEqualTo(1)
            verify(exactly = 1) { engine.restartIce() }
            coordinator.end()
        }

    @Test
    fun `a drop that leaves DISCONNECTED for CONNECTING before the deadline drops the debounce`() =
        runTest(UnconfinedTestDispatcher()) {
            startAsCaller()
            peerState.value = PeerConnectionState.CONNECTED

            peerState.value = PeerConnectionState.DISCONNECTED
            advanceTimeBy(1_000)
            peerState.value = PeerConnectionState.CONNECTING
            advanceTimeBy(10_000)
            runCurrent()

            assertThat(stalledCount).isEqualTo(0)
            verify(exactly = 0) { signals.emitReconnecting(any(), any(), any()) }
            verify(exactly = 0) { engine.restartIce() }
            coordinator.end()
        }

    @Test
    fun `a DISCONNECTED flap during an in-flight ICE restart does not restart again at the deadline`() =
        runTest(UnconfinedTestDispatcher()) {
            startAsCaller()
            peerState.value = PeerConnectionState.CONNECTED
            peerState.value = PeerConnectionState.FAILED

            peerState.value = PeerConnectionState.CONNECTING
            peerState.value = PeerConnectionState.DISCONNECTED
            advanceTimeBy(10_000)
            runCurrent()

            assertThat(stalledCount).isEqualTo(1)
            verify(exactly = 1) { signals.emitReconnecting(any(), any(), any()) }
            verify(exactly = 1) { engine.restartIce() }
            coordinator.end()
        }

    @Test
    fun `a cycle opened by an external trigger before the deadline owns the restart`() =
        runTest(UnconfinedTestDispatcher()) {
            startAsCaller()
            peerState.value = PeerConnectionState.CONNECTED
            peerState.value = PeerConnectionState.DISCONNECTED

            coordinator.beginReconnectCycle()
            advanceTimeBy(10_000)
            runCurrent()

            verify(exactly = 1) { signals.emitReconnecting(any(), any(), any()) }
            verify(exactly = 0) { engine.restartIce() }
            coordinator.end()
        }

    @Test
    fun `a FAILED during an in-flight ICE restart escalates to a fresh restart`() =
        runTest(UnconfinedTestDispatcher()) {
            startAsCaller()
            peerState.value = PeerConnectionState.CONNECTED
            peerState.value = PeerConnectionState.FAILED

            peerState.value = PeerConnectionState.CONNECTING
            peerState.value = PeerConnectionState.FAILED

            assertThat(stalledCount).isEqualTo(1)
            verify(exactly = 1) { signals.emitReconnecting(any(), any(), any()) }
            verify(exactly = 2) { engine.restartIce() }
            coordinator.end()
        }

    @Test
    fun `ICE connected while DTLS is still connecting is not connected`() = runTest(UnconfinedTestDispatcher()) {
        startAsCaller()

        iceState.value = IceConnectionState.CONNECTED
        peerState.value = PeerConnectionState.CONNECTING

        assertThat(connectedCount).isEqualTo(0)
        assertThat(coordinator.peerConnected).isFalse()
        peerState.value = PeerConnectionState.CONNECTED
        assertThat(connectedCount).isEqualTo(1)
        coordinator.end()
    }

    @Test
    fun `a mid-call FAILED restarts ICE and the caller renegotiates with a fresh offer`() =
        runTest(UnconfinedTestDispatcher()) {
            startAsCaller()
            peerState.value = PeerConnectionState.CONNECTED

            peerState.value = PeerConnectionState.FAILED

            assertThat(stalledCount).isEqualTo(1)
            verify(exactly = 1) { engine.restartIce() }
            coVerify(exactly = 1) {
                signals.emitOfferAcked("call-9", "v=0-restart", to = "peer", from = "me", negotiationId = 1)
            }
            coordinator.end()
        }

    @Test
    fun `a callee that never received the first offer restarts ICE but has nothing to renegotiate`() =
        runTest(UnconfinedTestDispatcher()) {
            startAsCallee()
            peerState.value = PeerConnectionState.CONNECTED

            peerState.value = PeerConnectionState.FAILED

            verify(exactly = 1) { engine.restartIce() }
            coVerify(exactly = 0) { signals.emitOfferAcked(any(), any(), any(), any(), any()) }
            coordinator.end()
        }

    @Test
    fun `a callee that changes network re-offers with the next epoch on FAILED`() =
        runTest(UnconfinedTestDispatcher()) {
            startAsCallee()
            incomingSignals.emit(remoteSignal("offer", negotiationId = 0, sdp = "v=0-first"))
            peerState.value = PeerConnectionState.CONNECTED

            peerState.value = PeerConnectionState.FAILED

            verify(exactly = 1) { engine.restartIce() }
            coVerify(exactly = 1) {
                signals.emitOfferAcked("call-9", "v=0-restart", to = "peer", from = "me", negotiationId = 1)
            }
            coordinator.end()
        }

    @Test
    fun `a DISCONNECTED degrading to FAILED stays one stall but does restart`() =
        runTest(UnconfinedTestDispatcher()) {
            startAsCaller()
            peerState.value = PeerConnectionState.CONNECTED
            peerState.value = PeerConnectionState.DISCONNECTED

            peerState.value = PeerConnectionState.FAILED

            assertThat(stalledCount).isEqualTo(1)
            verify(exactly = 1) { signals.emitReconnecting(any(), any(), any()) }
            verify(exactly = 1) { engine.restartIce() }
            coordinator.end()
        }

    @Test
    fun `recovery after a stall reports reconnected and media up again`() =
        runTest(UnconfinedTestDispatcher()) {
            startAsCaller()
            peerState.value = PeerConnectionState.CONNECTED
            peerState.value = PeerConnectionState.DISCONNECTED
            advanceTimeBy(3_600)
            runCurrent()

            peerState.value = PeerConnectionState.CONNECTED

            assertThat(connectedCount).isEqualTo(2)
            verify(exactly = 1) { signals.emitReconnected("call-9", "me") }
            coordinator.end()
        }

    @Test
    fun `retryIceRestart while stalled restarts ICE and the caller renegotiates again`() =
        runTest(UnconfinedTestDispatcher()) {
            startAsCaller()
            peerState.value = PeerConnectionState.CONNECTED
            peerState.value = PeerConnectionState.FAILED

            coordinator.retryIceRestart()

            verify(exactly = 2) { engine.restartIce() }
            coVerify(exactly = 1) {
                signals.emitOfferAcked("call-9", "v=0-restart", to = "peer", from = "me", negotiationId = 2)
            }
            coordinator.end()
        }

    @Test
    fun `retryIceRestart outside a stall is inert`() = runTest(UnconfinedTestDispatcher()) {
        startAsCaller()
        peerState.value = PeerConnectionState.CONNECTED

        coordinator.retryIceRestart()

        verify(exactly = 0) { engine.restartIce() }
        coordinator.end()
    }

    @Test
    fun `each stall cycle carries an incremented attempt`() = runTest(UnconfinedTestDispatcher()) {
        startAsCaller()
        peerState.value = PeerConnectionState.CONNECTED
        peerState.value = PeerConnectionState.DISCONNECTED
        advanceTimeBy(3_600)
        runCurrent()
        peerState.value = PeerConnectionState.CONNECTED

        peerState.value = PeerConnectionState.DISCONNECTED
        advanceTimeBy(3_600)
        runCurrent()

        verify(exactly = 1) { signals.emitReconnecting("call-9", "me", attempt = 1) }
        verify(exactly = 1) { signals.emitReconnecting("call-9", "me", attempt = 2) }
        coordinator.end()
    }

    @Test
    fun `the wire attempt is clamped at the gateway schema bound of 10`() =
        runTest(UnconfinedTestDispatcher()) {
            startAsCaller()
            peerState.value = PeerConnectionState.CONNECTED

            // 11 cycles stall→recover : au-delà de 10 le schéma gateway (Zod)
            // rejetterait le signal en silence — le fil doit rester à 10.
            repeat(11) {
                peerState.value = PeerConnectionState.DISCONNECTED
                advanceTimeBy(3_600)
                runCurrent()
                peerState.value = PeerConnectionState.CONNECTED
            }

            verify(exactly = 1) { signals.emitReconnecting("call-9", "me", attempt = 9) }
            verify(exactly = 2) { signals.emitReconnecting("call-9", "me", attempt = 10) }
            verify(exactly = 0) { signals.emitReconnecting("call-9", "me", attempt = 11) }
            coordinator.end()
        }

    // MARK: - §3.5 negotiation-epoch staleness (mirrors iOS CallManager)
    //
    // The gateway's buffered-offer replay (§4.6) and an ICE-restart racing a peer's
    // in-flight answer can both deliver a signal from an OLDER negotiation after a
    // newer one was already sent/seen. Every branch of onRemoteSignal must drop it.

    @Test
    fun `a stale offer arriving after a newer one is dropped`() = runTest(UnconfinedTestDispatcher()) {
        startAsCallee()

        incomingSignals.emit(remoteSignal("offer", negotiationId = 3, sdp = "v=0-fresh"))
        incomingSignals.emit(remoteSignal("offer", negotiationId = 2, sdp = "v=0-stale"))

        coVerify(exactly = 1) { engine.setRemoteDescription(match { it.description == "v=0-fresh" }) }
        coVerify(exactly = 0) { engine.setRemoteDescription(match { it.description == "v=0-stale" }) }
        coordinator.end()
    }

    @Test
    fun `a stale answer from before an ICE restart is dropped, the fresh one is applied`() =
        runTest(UnconfinedTestDispatcher()) {
            startAsCaller()
            peerState.value = PeerConnectionState.CONNECTED
            peerState.value = PeerConnectionState.FAILED // restarts: negotiationId 0 -> 1, fresh offer sent

            incomingSignals.emit(remoteSignal("answer", negotiationId = 0, sdp = "v=0-stale-answer"))
            incomingSignals.emit(remoteSignal("answer", negotiationId = 1, sdp = "v=0-fresh-answer"))

            coVerify(exactly = 0) { engine.setRemoteDescription(match { it.description == "v=0-stale-answer" }) }
            coVerify(exactly = 1) { engine.setRemoteDescription(match { it.description == "v=0-fresh-answer" }) }
            coordinator.end()
        }

    @Test
    fun `an ICE candidate from a superseded negotiation is dropped`() = runTest(UnconfinedTestDispatcher()) {
        startAsCallee()
        incomingSignals.emit(remoteSignal("offer", negotiationId = 3, sdp = "v=0-offer"))

        incomingSignals.emit(remoteSignal("ice-candidate", negotiationId = 2, candidate = "candidate:stale"))
        incomingSignals.emit(remoteSignal("ice-candidate", negotiationId = 3, candidate = "candidate:fresh"))

        verify(exactly = 0) { engine.addIceCandidate(match { it.sdp == "candidate:stale" }) }
        verify(exactly = 1) { engine.addIceCandidate(match { it.sdp == "candidate:fresh" }) }
        coordinator.end()
    }

    @Test
    fun `a signal with no negotiationId is treated as generation 0 and accepted`() =
        runTest(UnconfinedTestDispatcher()) {
            startAsCallee()

            incomingSignals.emit(remoteSignal("offer", negotiationId = null, sdp = "v=0-legacy"))

            coVerify(exactly = 1) { engine.setRemoteDescription(match { it.description == "v=0-legacy" }) }
            coordinator.end()
        }

    // MARK: - Screen share renegotiation (#13332, mirrors iOS screenShareNeedsRenegotiation)

    @Test
    fun `an engine renegotiation request sends a fresh offer of the next generation, from the callee too`() =
        runTest(UnconfinedTestDispatcher()) {
            startAsCallee()
            incomingSignals.emit(remoteSignal("offer", negotiationId = 2, sdp = "v=0-offer"))

            renegotiations.emit(Unit)

            coVerify(exactly = 1) { engine.setLocalDescription(match { it.type == SessionDescription.Type.OFFER }) }
            coVerify(exactly = 1) {
                signals.emitOfferAcked("call-9", "v=0-restart", to = "peer", from = "me", negotiationId = 3)
            }
            coordinator.end()
        }

    @Test
    fun `a renegotiation request after the call ended sends nothing`() = runTest(UnconfinedTestDispatcher()) {
        startAsCaller()
        coordinator.end()

        renegotiations.emit(Unit)

        coVerify(exactly = 0) { signals.emitOfferAcked(any(), any(), any(), any(), any()) }
    }

    // MARK: - Speaker routing (#4798)
    //
    // The unit-test JVM's `android.jar` stub reports `Build.VERSION.SDK_INT == 0`
    // (no Robolectric here), so `CallAudioRoute.actionFor` always resolves to the
    // legacy `SetSpeakerphoneOn` branch — exactly the branch these tests assert on.
    // The API-31+ branch selection itself is covered exhaustively, as a pure
    // function, by CallAudioRouteTest.

    @Test
    fun `an outgoing audio call defaults to the earpiece`() = runTest(UnconfinedTestDispatcher()) {
        startAsCaller(isVideo = false)

        verify(exactly = 1) { audioManager.isSpeakerphoneOn = false }
        coordinator.end()
    }

    @Test
    fun `an outgoing video call defaults to the loudspeaker`() = runTest(UnconfinedTestDispatcher()) {
        startAsCaller(isVideo = true)

        verify(exactly = 1) { audioManager.isSpeakerphoneOn = true }
        coordinator.end()
    }

    @Test
    fun `starting a call routes audio into communication mode`() = runTest(UnconfinedTestDispatcher()) {
        startAsCaller()

        verify(exactly = 1) { audioManager.mode = AudioManager.MODE_IN_COMMUNICATION }
        coordinator.end()
    }

    @Test
    fun `ending a call restores the normal audio mode`() = runTest(UnconfinedTestDispatcher()) {
        startAsCaller(isVideo = false)

        coordinator.end()

        verify(exactly = 1) { audioManager.mode = AudioManager.MODE_NORMAL }
    }

    @Test
    fun `ending without ever routing call audio leaves the audio state untouched`() =
        runTest(UnconfinedTestDispatcher()) {
            coordinator.end()

            verify(exactly = 0) { audioManager.mode = any() }
            verify(exactly = 0) { audioManager.isSpeakerphoneOn = any() }
        }

    @Test
    fun `toggling the speaker on routes to the loudspeaker`() = runTest(UnconfinedTestDispatcher()) {
        startAsCaller(isVideo = false)

        coordinator.setSpeakerEnabled(true)

        verify(exactly = 1) { audioManager.isSpeakerphoneOn = true }
        coordinator.end()
    }

    @Test
    fun `toggling the speaker off routes back to the earpiece`() = runTest(UnconfinedTestDispatcher()) {
        startAsCaller(isVideo = true)

        coordinator.setSpeakerEnabled(false)

        verify(exactly = 1) { audioManager.isSpeakerphoneOn = false }
        coordinator.end()
    }

    @Test
    fun `ending a call started on the loudspeaker also clears the speaker route`() =
        runTest(UnconfinedTestDispatcher()) {
            startAsCaller(isVideo = true)

            coordinator.end()

            // Undoes the video-call default (isSpeakerphoneOn = true at start) —
            // without this, the route survives the call and leaks onto whatever
            // audio plays next (e.g. a voice message coming out of the loudspeaker
            // while the phone is held to the ear).
            verify(exactly = 1) { audioManager.isSpeakerphoneOn = false }
        }

    @Test
    fun `an explicit speakerOn intent overrides the isVideo default on startIncoming`() =
        runTest(UnconfinedTestDispatcher()) {
            // An audio call (isVideo = false) would default to the earpiece, but the
            // caller (CallViewModel.accept) already knows the user tapped the
            // speaker button while the join ACK was in flight — that intent must win.
            coordinator.startIncoming(
                this, "call-9", emptyList(), peerId = "peer", selfId = "me", isVideo = false,
                onMediaConnected = {}, onMediaStalled = {}, speakerOn = true,
            )

            verify(exactly = 1) { audioManager.isSpeakerphoneOn = true }
            verify(exactly = 0) { audioManager.isSpeakerphoneOn = false }
            coordinator.end()
        }

    @Test
    fun `the speaker preference is re-applied fresh on the next call`() = runTest(UnconfinedTestDispatcher()) {
        startAsCaller(isVideo = true)
        coordinator.setSpeakerEnabled(false)
        coordinator.end()

        startAsCaller(isVideo = true)

        // Twice total across both calls: the fresh video-default for call 2 must
        // still fire even though the previous call's explicit toggle left it off.
        verify(exactly = 2) { audioManager.isSpeakerphoneOn = true }
        coordinator.end()
    }

    @Test
    fun `an offer that lands between the join and the connection opening is still answered`() = runTest(UnconfinedTestDispatcher()) {
        coordinator.holdIncomingSignals(this, "call-9")
        incomingSignals.emit(remoteSignal("offer", sdp = "v=0-offer"))

        startAsCallee()

        coVerify(exactly = 1) { engine.setRemoteDescription(match { it.type == SessionDescription.Type.OFFER && it.description == "v=0-offer" }) }
        coVerify(exactly = 1) { signals.emitAnswerAcked("call-9", "v=0-answer", to = "peer", from = "me", negotiationId = 0) }
        coordinator.end()
    }

    @Test
    fun `held signals keep their order and the live ones follow them once`() = runTest(UnconfinedTestDispatcher()) {
        coordinator.holdIncomingSignals(this, "call-9")
        incomingSignals.emit(remoteSignal("offer", sdp = "v=0-offer"))
        incomingSignals.emit(remoteSignal("ice-candidate", candidate = "held"))

        startAsCallee()
        incomingSignals.emit(remoteSignal("ice-candidate", candidate = "live"))

        coVerify(exactly = 1) { engine.addIceCandidate(match { it.sdp == "held" }) }
        coVerify(exactly = 1) { engine.addIceCandidate(match { it.sdp == "live" }) }
        coordinator.end()
    }

    @Test
    fun `a held signal of another call is never applied`() = runTest(UnconfinedTestDispatcher()) {
        coordinator.holdIncomingSignals(this, "call-9")
        incomingSignals.emit(remoteSignal("offer", sdp = "v=0-offer").copy(callId = "call-other"))

        startAsCallee()

        coVerify(exactly = 0) { engine.setRemoteDescription(any()) }
        coordinator.end()
    }

    @Test
    fun `ending before the connection opens drops what was held`() = runTest(UnconfinedTestDispatcher()) {
        coordinator.holdIncomingSignals(this, "call-9")
        incomingSignals.emit(remoteSignal("offer", sdp = "v=0-offer"))
        coordinator.end()

        startAsCallee()

        coVerify(exactly = 0) { engine.setRemoteDescription(any()) }
        coordinator.end()
    }

    // --- #21043 : la survie vidéo ne lit que le lien d'un appel connecté, le palier suit le lien comme iOS ---

    private val poorBitrate = 400_000

    private fun poorTick(atMs: Long) = CallQualityTick(atMs, 600.0, 0.0, 5.0, 0L, 0L, relayed = false)

    private fun CoroutineScope.startVideoCaller(feed: CallQualityStatsFeed, connected: () -> Boolean) {
        coordinator = WebRtcCallCoordinator(engine, signals, context, GroupCallNameSource.NONE, statsFeed = feed)
        coordinator.isCallConnected = connected
        startAsCaller(isVideo = true)
    }

    @Test
    fun `a poor tick received while reconnecting still moves the camera tier, as iOS adjustBitrate does`() = runTest(UnconfinedTestDispatcher()) {
        val feed = CallQualityStatsFeed()
        startVideoCaller(feed) { false }

        feed.record(poorTick(0))

        verify(exactly = 1) { engine.setCameraVideoBudget(match { it.maxBitrateBps == poorBitrate }, false) }
        coordinator.end()
    }

    @Test
    fun `the survival advances only while the host says the call is connected`() = runTest(UnconfinedTestDispatcher()) {
        var connected = false
        startVideoCaller(CallQualityStatsFeed()) { connected }
        assertThat(coordinator.survivalAdvances).isFalse()

        connected = true
        assertThat(coordinator.survivalAdvances).isTrue()
        coordinator.end()
    }

    @Test
    fun `the link of a primary that left a group which goes on no longer feeds the survival`() = runTest(UnconfinedTestDispatcher()) {
        startVideoCaller(CallQualityStatsFeed()) { true }
        coordinator.onParticipantJoined("peer")
        coordinator.onParticipantJoined("bob")
        assertThat(coordinator.survivalAdvances).isTrue()

        coordinator.onParticipantLeft(CallParticipantLeftPayload(callId = "call-9", userId = "peer"))

        assertThat(coordinator.groupMesh.value.isPrimaryVacated).isTrue()
        assertThat(coordinator.survivalAdvances).isFalse()
        coordinator.end()
    }

    // --- #13740 : le maillage d'un appel de groupe se pose AU-DESSUS du duo ---

    @Test
    fun `a third member's offer never reaches the primary's connection`() = runTest(UnconfinedTestDispatcher()) {
        startAsCallee()
        incomingSignals.emit(remoteSignal("offer", sdp = "v=0-offer"))
        incomingSignals.emit(remoteSignal("offer", sdp = "v=0-bob").let { it.copy(signal = it.signal.copy(from = "bob")) })

        coVerify(exactly = 1) { engine.setRemoteDescription(any()) }
        verify(exactly = 1) { engine.openMeshPeer(any(), any()) }
        coordinator.end()
    }

    @Test
    fun `a duo's re-joining peer is offered by the call's own connection, never by a mesh link`() = runTest(UnconfinedTestDispatcher()) {
        startAsCaller()
        coordinator.onParticipantJoined("peer")
        coordinator.onParticipantJoined("peer")

        verify(exactly = 0) { engine.openMeshPeer(any(), any()) }
        coVerify(exactly = 2) { engine.createOffer() }
        coordinator.end()
    }

    @Test
    fun `a group caller offers the second joiner through the mesh, addressed to it`() = runTest(UnconfinedTestDispatcher()) {
        coordinator.startOutgoing(
            this, "call-9", emptyList(), peerId = "", selfId = "me", isVideo = false,
            onMediaConnected = {}, onMediaStalled = {},
        )
        coordinator.onParticipantJoined("alice")
        coordinator.onParticipantJoined("bob")

        coVerify(exactly = 1) { engine.createOffer() }
        coVerify(exactly = 1) { signals.emitOfferAcked("call-9", any(), to = "alice", from = "me", negotiationId = 0) }
        verify(exactly = 1) { engine.openMeshPeer(any(), any()) }
        assertThat(coordinator.groupMesh.value.roster.members.map { it.userId }).containsExactly("alice", "bob").inOrder()
        coordinator.end()
    }

    // --- Sonnerie préchauffée (#24456) : pair ouvert à la sonnerie, offre retenue, réponse au décroché ---

    private val ringRelay = listOf(SocketIceServer(urls = listOf("turn:ring"), username = "u", credential = "p"))

    @Test
    fun `a ringing call opens its pair with the rung relays and takes no camera, route or answer`() = runTest(UnconfinedTestDispatcher()) {
        val warmed = coordinator.warmIncoming(this, "call-9", ringRelay, peerId = "peer", selfId = "me")

        assertThat(warmed).isTrue()
        assertThat(coordinator.hasWarmPair("call-9")).isTrue()
        verify(exactly = 1) { engine.createWarmConnection(ringRelay) }
        verify(exactly = 0) { engine.createConnection(any(), any()) }
        coordinator.end()
    }

    @Test
    fun `the offer relayed during the ring is kept and nothing is answered or sent before the answer`() = runTest(UnconfinedTestDispatcher()) {
        coordinator.warmIncoming(this, "call-9", ringRelay, peerId = "peer", selfId = "me")

        incomingSignals.emit(remoteSignal("offer", negotiationId = 1, sdp = "v=0-ring-offer"))

        coVerify(exactly = 0) { engine.setRemoteDescription(any()) }
        coVerify(exactly = 0) { engine.createAnswer() }
        coVerify(exactly = 0) { signals.emitAnswerAcked(any(), any(), any(), any(), any()) }
        verify(exactly = 0) { signals.emitIceCandidate(any(), any(), any(), any(), any(), any(), any()) }
        coordinator.end()
    }

    @Test
    fun `answering takes the warm pair and answers the kept offer without opening a second pair`() = runTest(UnconfinedTestDispatcher()) {
        coordinator.warmIncoming(this, "call-9", ringRelay, peerId = "peer", selfId = "me")
        incomingSignals.emit(remoteSignal("offer", negotiationId = 1, sdp = "v=0-ring-offer"))

        coordinator.startIncoming(
            this, "call-9", ringRelay, peerId = "peer", selfId = "me", isVideo = true,
            onMediaConnected = { connectedCount += 1 }, onMediaStalled = {},
        )

        verify(exactly = 1) { engine.commitWarmConnection(enableVideo = true) }
        verify(exactly = 0) { engine.createConnection(any(), any()) }
        coVerify(exactly = 1) { engine.setRemoteDescription(match { it.description == "v=0-ring-offer" }) }
        coVerify(exactly = 1) { signals.emitAnswerAcked("call-9", "v=0-answer", to = "peer", from = "me", negotiationId = 1) }
        assertThat(coordinator.hasWarmPair("call-9")).isFalse()
        coordinator.end()
    }

    @Test
    fun `an answer picked before the offer arrives answers it the moment it comes`() = runTest(UnconfinedTestDispatcher()) {
        coordinator.warmIncoming(this, "call-9", ringRelay, peerId = "peer", selfId = "me")
        coordinator.startIncoming(
            this, "call-9", ringRelay, peerId = "peer", selfId = "me", isVideo = false,
            onMediaConnected = {}, onMediaStalled = {},
        )

        incomingSignals.emit(remoteSignal("offer", negotiationId = 1, sdp = "v=0-late-offer"))

        coVerify(exactly = 1) { signals.emitAnswerAcked("call-9", "v=0-answer", to = "peer", from = "me", negotiationId = 1) }
        coordinator.end()
    }

    @Test
    fun `a fresh relay set is given to the warm pair only when it differs`() = runTest(UnconfinedTestDispatcher()) {
        every { engine.updateIceServers(any()) } returns true
        coordinator.warmIncoming(this, "call-9", ringRelay, peerId = "peer", selfId = "me")

        coordinator.refreshWarmIceServers(ringRelay)
        verify(exactly = 0) { engine.updateIceServers(any()) }

        val fresh = listOf(SocketIceServer(urls = listOf("turn:ack"), username = "u2", credential = "p2"))
        coordinator.refreshWarmIceServers(fresh)
        verify(exactly = 1) { engine.updateIceServers(fresh) }
        coordinator.end()
    }

    @Test
    fun `ending the ring releases the warm pair and its camera`() = runTest(UnconfinedTestDispatcher()) {
        coordinator.warmIncoming(this, "call-9", ringRelay, peerId = "peer", selfId = "me")

        coordinator.end()

        verify(atLeast = 1) { engine.close() }
        assertThat(coordinator.hasWarmPair("call-9")).isFalse()
    }

    @Test
    fun `a pair that cannot open is reported so the answer opens its own`() = runTest(UnconfinedTestDispatcher()) {
        every { engine.createWarmConnection(any()) } throws me.meeshy.sdk.model.call.WebRtcError.RelayRequired()

        val warmed = coordinator.warmIncoming(this, "call-9", emptyList(), peerId = "peer", selfId = "me")

        assertThat(warmed).isFalse()
        assertThat(coordinator.hasWarmPair("call-9")).isFalse()
    }

    @Test
    fun `holding the signals of a warm call keeps the offer already kept`() = runTest(UnconfinedTestDispatcher()) {
        coordinator.warmIncoming(this, "call-9", ringRelay, peerId = "peer", selfId = "me")
        incomingSignals.emit(remoteSignal("offer", negotiationId = 1, sdp = "v=0-ring-offer"))

        coordinator.holdIncomingSignals(this, "call-9")
        coordinator.startIncoming(
            this, "call-9", ringRelay, peerId = "peer", selfId = "me", isVideo = false,
            onMediaConnected = {}, onMediaStalled = {},
        )

        coVerify(exactly = 1) { signals.emitAnswerAcked("call-9", "v=0-answer", to = "peer", from = "me", negotiationId = 1) }
        coordinator.end()
    }

    @Test
    fun `a mic cut during the ring is told to the peer when the warm pair is taken, as on the cold path`() =
        runTest(UnconfinedTestDispatcher()) {
            coordinator.warmIncoming(this, "call-9", ringRelay, peerId = "peer", selfId = "me")
            coordinator.setMuted(true)

            coordinator.startIncoming(
                this, "call-9", ringRelay, peerId = "peer", selfId = "me", isVideo = false,
                onMediaConnected = {}, onMediaStalled = {},
            )

            verify(exactly = 1) { signals.emitToggleAudio("call-9", enabled = false) }
            verify { engine.setAudioEnabled(false) }
            coordinator.end()
        }

    // --- #26279 : un pair revenu qui tient sa connexion n'est pas renégocié ---

    private suspend fun CoroutineScope.startNegotiatedCaller() {
        startAsCaller()
        coordinator.onParticipantJoined("peer")
        incomingSignals.emit(remoteSignal("answer", negotiationId = 0, sdp = "v=0-answer"))
    }

    @Test
    fun `a returning peer that kept its connection over a live link gets no offer`() =
        runTest(UnconfinedTestDispatcher()) {
            startNegotiatedCaller()
            peerState.value = PeerConnectionState.CONNECTED

            coordinator.onParticipantJoined("peer", mediaConnectionKept = true)
            advanceTimeBy(30_000)

            coVerify(exactly = 1) { engine.createOffer() }
            verify(exactly = 0) { engine.restartIce() }
            coordinator.end()
        }

    @Test
    fun `a returning peer is offered when the link is dead or when it declares nothing`() =
        runTest(UnconfinedTestDispatcher()) {
            startNegotiatedCaller()
            peerState.value = PeerConnectionState.CONNECTED
            coordinator.onParticipantJoined("peer")
            coVerify(exactly = 2) { engine.createOffer() }

            incomingSignals.emit(remoteSignal("answer", negotiationId = 0, sdp = "v=0-answer-2"))
            peerState.value = PeerConnectionState.FAILED
            coordinator.onParticipantJoined("peer", mediaConnectionKept = true)

            coVerify(atLeast = 3) { engine.createOffer() }
            coordinator.end()
        }

    @Test
    fun `a returning peer that keeps its connection is offered while one of my offers awaits its answer`() =
        runTest(UnconfinedTestDispatcher()) {
            startNegotiatedCaller()
            peerState.value = PeerConnectionState.CONNECTED
            renegotiations.emit(Unit)
            coVerify(exactly = 2) { engine.createOffer() }

            coordinator.onParticipantJoined("peer", mediaConnectionKept = true)

            coVerify(exactly = 3) { engine.createOffer() }
            coordinator.end()
        }

    @Test
    fun `a kept declaration over a link never negotiated is offered`() = runTest(UnconfinedTestDispatcher()) {
        startAsCaller()

        coordinator.onParticipantJoined("peer", mediaConnectionKept = true)

        coVerify(exactly = 1) { engine.createOffer() }
        coordinator.end()
    }

    @Test
    fun `media that does not come back within the ICE restart budget is renegotiated`() =
        runTest(UnconfinedTestDispatcher()) {
            startNegotiatedCaller()
            peerState.value = PeerConnectionState.CONNECTING

            coordinator.onParticipantJoined("peer", mediaConnectionKept = true)
            advanceTimeBy(9_000)
            runCurrent()
            coVerify(exactly = 1) { engine.createOffer() }

            advanceTimeBy(1_100)
            runCurrent()

            coVerify(exactly = 2) { engine.createOffer() }
            verify(exactly = 1) { engine.restartIce() }
            coordinator.end()
        }

    @Test
    fun `the connection is declared held only while a call has it neither closed nor failed`() =
        runTest(UnconfinedTestDispatcher()) {
            assertThat(coordinator.holdsConnection).isFalse()
            startAsCaller()
            peerState.value = PeerConnectionState.DISCONNECTED
            assertThat(coordinator.holdsConnection).isTrue()
            peerState.value = PeerConnectionState.FAILED
            assertThat(coordinator.holdsConnection).isFalse()
            peerState.value = PeerConnectionState.CLOSED
            assertThat(coordinator.holdsConnection).isFalse()
            coordinator.end()
        }
}
