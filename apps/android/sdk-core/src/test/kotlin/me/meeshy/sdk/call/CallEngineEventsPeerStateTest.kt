package me.meeshy.sdk.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test
import org.webrtc.PeerConnection.PeerConnectionState

/**
 * L'état de connexion COMPLET du pair (ICE + DTLS) est observable comme un niveau, pas seulement comme un
 * événement : c'est l'autorité de « connecté » (iOS `RTCPeerConnectionState`), relue au rattrapage par niveau.
 */
class CallEngineEventsPeerStateTest {

    @Test
    fun `the peer connection state follows the observer`() {
        val events = CallEngineEvents()

        events.observer.onConnectionChange(PeerConnectionState.CONNECTING)
        events.observer.onConnectionChange(PeerConnectionState.CONNECTED)

        assertThat(events.peerConnectionState.value).isEqualTo(PeerConnectionState.CONNECTED)
    }

    @Test
    fun `a reset hands the next call a NEW peer connection state`() {
        val events = CallEngineEvents()
        events.observer.onConnectionChange(PeerConnectionState.FAILED)

        events.reset()

        assertThat(events.peerConnectionState.value).isEqualTo(PeerConnectionState.NEW)
    }
}
