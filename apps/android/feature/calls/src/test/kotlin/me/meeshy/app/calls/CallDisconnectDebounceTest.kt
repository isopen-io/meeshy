package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import me.meeshy.app.calls.CallDisconnectDebounce.Verdict
import org.junit.Test
import org.webrtc.PeerConnection.PeerConnectionState

/**
 * La loi du débounce de coupure, état par état, contre iOS `WebRTCService+ClientDelegate`
 * (`didChangeConnectionState`) et `QualityThresholds.disconnectDebounceSeconds`.
 */
class CallDisconnectDebounceTest {

    @Test
    fun `the debounce window is the iOS 3_5 s`() {
        assertThat(CallDisconnectDebounce.DISCONNECT_DEBOUNCE_MS).isEqualTo(3_500L)
    }

    @Test
    fun `only a complete ICE and DTLS connection is up`() {
        assertThat(CallDisconnectDebounce.verdictOf(PeerConnectionState.CONNECTED)).isEqualTo(Verdict.Up)
    }

    @Test
    fun `a disconnect waits for the deadline`() {
        assertThat(CallDisconnectDebounce.verdictOf(PeerConnectionState.DISCONNECTED)).isEqualTo(Verdict.Pending)
    }

    @Test
    fun `a failure is decisive`() {
        assertThat(CallDisconnectDebounce.verdictOf(PeerConnectionState.FAILED)).isEqualTo(Verdict.Failed)
    }

    @Test
    fun `pre-connection and closing states drop any pending deadline without signalling`() {
        val quiet = listOf(PeerConnectionState.NEW, PeerConnectionState.CONNECTING, PeerConnectionState.CLOSED)
            .map(CallDisconnectDebounce::verdictOf)

        assertThat(quiet).containsExactly(Verdict.Quiet, Verdict.Quiet, Verdict.Quiet)
    }
}
