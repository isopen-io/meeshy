package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.socket.SocketEventNames
import org.junit.Test

/**
 * #25359 — celui qui est resté dans l'appel lit que l'autre se reconnecte. Les charges ci-dessous sont celles que la
 * passerelle émet (`call-peer-reconnection.ts` : callId, participantId, userId, attempt), dans cet ordre de champs.
 */
class CallPeerReconnectionTest {

    private val reconnectingFrame = """{"callId":"c1","participantId":"cp-9","userId":"u2","attempt":2}"""
    private val reconnectedFrame = """{"callId":"c1","participantId":"cp-9","userId":"u2"}"""

    @Test
    fun `the gateway reconnecting frame is decoded with its server-stamped identity`() {
        assertThat(CallSignalMapper.peerReconnecting(reconnectingFrame))
            .isEqualTo(CallPeerReconnectingPayload(callId = "c1", participantId = "cp-9", userId = "u2", attempt = 2))
    }

    @Test
    fun `the gateway reconnected frame is decoded`() {
        assertThat(CallSignalMapper.peerReconnected(reconnectedFrame))
            .isEqualTo(CallPeerReconnectedPayload(callId = "c1", participantId = "cp-9", userId = "u2"))
    }

    @Test
    fun `a frame that names nobody or no call is inert`() {
        assertThat(CallSignalMapper.peerReconnecting("""{"callId":"c1","participantId":"cp-9","attempt":1}""")).isNull()
        assertThat(CallSignalMapper.peerReconnecting("""{"callId":"c1","userId":" "}""")).isNull()
        assertThat(CallSignalMapper.peerReconnecting("""{"callId":"","userId":"u2"}""")).isNull()
        assertThat(CallSignalMapper.peerReconnected("""{"callId":"c1"}""")).isNull()
        assertThat(CallSignalMapper.peerReconnected("not json")).isNull()
    }

    @Test
    fun `a frame from a newer gateway with extra fields still decodes`() {
        assertThat(CallSignalMapper.peerReconnecting("""{"callId":"c1","userId":"u2","attempt":1,"since":123}""")?.userId)
            .isEqualTo("u2")
    }

    @Test
    fun `both frames are inert to the call state machine`() {
        assertThat(CallSignalMapper.map(SocketEventNames.CALL_PEER_RECONNECTING, reconnectingFrame)).isNull()
        assertThat(CallSignalMapper.map(SocketEventNames.CALL_PEER_RECONNECTED, reconnectedFrame)).isNull()
    }

    @Test
    fun `a peer is marked on reconnecting and found by user id`() {
        val ledger = CallPeerReconnectionLedger().reconnecting("u2")
        assertThat(ledger.isAnyReconnecting).isTrue()
        assertThat(ledger.isReconnecting("u2")).isTrue()
        assertThat(ledger.isReconnecting("cp-9")).isFalse()
    }

    @Test
    fun `peer reconnected lifts the mark`() {
        assertThat(CallPeerReconnectionLedger().reconnecting("u2").reconnected("u2").isAnyReconnecting).isFalse()
    }

    @Test
    fun `a departure lifts the mark of that person only`() {
        val ledger = CallPeerReconnectionLedger().reconnecting("u2").reconnecting("u3").participantLeft("u2")
        assertThat(ledger.reconnecting).containsExactly("u3")
    }

    @Test
    fun `a departure frame without a user id lifts nothing and a blank id marks nothing`() {
        val ledger = CallPeerReconnectionLedger().reconnecting("u2")
        assertThat(ledger.participantLeft(null)).isEqualTo(ledger)
        assertThat(CallPeerReconnectionLedger().reconnecting(" ").isAnyReconnecting).isFalse()
    }

    @Test
    fun `a repeated reconnecting attempt keeps one mark`() {
        assertThat(CallPeerReconnectionLedger().reconnecting("u2").reconnecting("u2").reconnecting).containsExactly("u2")
    }

    @Test
    fun `the peer reconnecting icon sits after my own reconnection and before the muted mic`() {
        assertThat(CallStateIcons.stage(isReconnecting = true, isPeerMuted = true, isSignalingDegraded = true, isPeerReconnecting = true))
            .containsExactly(
                CallStateIcon.RECONNECTING, CallStateIcon.PEER_RECONNECTING, CallStateIcon.PEER_MUTED, CallStateIcon.SIGNALING_DEGRADED,
            ).inOrder()
        assertThat(CallStateIcons.stage(isReconnecting = false, isPeerMuted = false, isSignalingDegraded = false))
            .isEmpty()
    }

    @Test
    fun `the reduced frame ranks the peer reconnection under mine and the lost server but over the muted mic`() {
        assertThat(CallStateIcons.mostSerious(isReconnecting = false, isSignalingDegraded = false, isPeerMuted = true, isPeerReconnecting = true))
            .isEqualTo(CallStateIcon.PEER_RECONNECTING)
        assertThat(CallStateIcons.mostSerious(isReconnecting = true, isSignalingDegraded = false, isPeerMuted = false, isPeerReconnecting = true))
            .isEqualTo(CallStateIcon.RECONNECTING)
    }
}
