package me.meeshy.sdk.call

import android.content.Context
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
import io.mockk.verify
import me.meeshy.sdk.model.call.CallIceTransport
import me.meeshy.sdk.model.call.SocketIceServer
import me.meeshy.sdk.model.call.WebRtcError
import org.junit.Assert.assertThrows
import org.junit.Test
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory

/** #22325 : « masquer mon adresse IP » force le relais sur CHAQUE pair — appel, maillage de groupe, aperçu. */
class CallAddressPrivacyPeersTest {
    private val stun = SocketIceServer(urls = listOf("stun:stun.example:3478"))
    private val turn = SocketIceServer(urls = listOf("turn:relay.example:3478"), username = "u", credential = "p")

    private class Rig(hides: Boolean) {
        val store = InMemoryCallAddressPrivacyStore(initial = hides)
        val configs = mutableListOf<PeerConnection.RTCConfiguration>()
        val peer: PeerConnection = mockk(relaxed = true) { every { setConfiguration(any()) } returns true }
        val factory: PeerConnectionFactory = mockk(relaxed = true) {
            every { createPeerConnection(capture(configs), any<PeerConnection.Observer>()) } returns peer
        }
        val engine = WebRtcEngine(
            appContext = mockk<Context>(relaxed = true),
            stackProvider = { WebRtcStack(InertEglBase(), factory) },
            activityGate = CallActivityGate(),
            iceTransport = store::transport,
        )
        val meshListener = mockk<CallMeshPeerListener>(relaxed = true)
        val previewListener = mockk<CallPreviewPeerListener>(relaxed = true)
    }

    @Test
    fun `reglage actif, l'appel, le maillage et l'apercu partent tous en RELAY`() {
        val rig = Rig(hides = true)

        rig.engine.createConnection(listOf(stun, turn))
        rig.engine.openMeshPeer(CallMeshPeerConfig(listOf(stun, turn), sendsAudio = false, sendsVideo = false), rig.meshListener)
        rig.engine.openPreviewPeer(CallPreviewPeerConfig(listOf(stun, turn), receiveOnly = true, sendsAudio = false, sendsVideo = false), rig.previewListener)

        assertThat(rig.configs).hasSize(3)
        assertThat(rig.configs.map { it.iceTransportsType }).containsExactly(
            PeerConnection.IceTransportsType.RELAY,
            PeerConnection.IceTransportsType.RELAY,
            PeerConnection.IceTransportsType.RELAY,
        )
        assertThat(rig.configs.flatMap { c -> c.iceServers.flatMap { it.urls } }).containsExactly(
            "turn:relay.example:3478", "turn:relay.example:3478", "turn:relay.example:3478",
        )
    }

    @Test
    fun `reglage coupe, chaque configuration reste ALL avec ses serveurs complets`() {
        val rig = Rig(hides = false)

        rig.engine.createConnection(listOf(stun, turn))
        rig.engine.openMeshPeer(CallMeshPeerConfig(listOf(stun, turn), sendsAudio = false, sendsVideo = false), rig.meshListener)
        rig.engine.openPreviewPeer(CallPreviewPeerConfig(listOf(stun), receiveOnly = true, sendsAudio = false, sendsVideo = false), rig.previewListener)

        assertThat(rig.configs.map { it.iceTransportsType }).containsExactly(
            PeerConnection.IceTransportsType.ALL,
            PeerConnection.IceTransportsType.ALL,
            PeerConnection.IceTransportsType.ALL,
        )
        assertThat(rig.configs[0].iceServers).hasSize(2)
    }

    @Test
    fun `sans URL TURN l'appel masque echoue en le disant et n'ouvre aucun pair`() {
        val rig = Rig(hides = true)

        assertThrows(WebRtcError.RelayRequired::class.java) { rig.engine.createConnection(listOf(stun)) }
        assertThrows(WebRtcError.RelayRequired::class.java) { rig.engine.createConnection(emptyList()) }

        verify(exactly = 0) { rig.factory.createPeerConnection(any<PeerConnection.RTCConfiguration>(), any<PeerConnection.Observer>()) }
    }

    @Test
    fun `sans URL TURN le maillage et l'apercu masques sont refuses avant toute piste`() {
        val rig = Rig(hides = true)

        assertThrows(WebRtcError.RelayRequired::class.java) {
            rig.engine.openMeshPeer(CallMeshPeerConfig(listOf(stun), sendsAudio = true, sendsVideo = true), rig.meshListener)
        }
        assertThrows(WebRtcError.RelayRequired::class.java) {
            rig.engine.openPreviewPeer(CallPreviewPeerConfig(listOf(stun), receiveOnly = false, sendsAudio = true, sendsVideo = false), rig.previewListener)
        }

        verify(exactly = 0) { rig.factory.createPeerConnection(any<PeerConnection.RTCConfiguration>(), any<PeerConnection.Observer>()) }
        verify(exactly = 0) { rig.factory.createAudioTrack(any(), any()) }
    }

    @Test
    fun `un rafraichissement TURN en mode masque garde RELAY et ne reintroduit aucun STUN`() {
        val rig = Rig(hides = true)
        rig.engine.createConnection(listOf(turn))
        val applied = slot<PeerConnection.RTCConfiguration>()
        every { rig.peer.setConfiguration(capture(applied)) } returns true

        assertThat(rig.engine.updateIceServers(listOf(stun, turn))).isTrue()
        assertThat(applied.captured.iceTransportsType).isEqualTo(PeerConnection.IceTransportsType.RELAY)
        assertThat(applied.captured.iceServers.flatMap { it.urls }).containsExactly("turn:relay.example:3478")

        assertThat(rig.engine.updateIceServers(listOf(stun))).isFalse()
    }

    @Test
    fun `le transport d'un appel ne change pas quand le reglage bascule en cours d'appel`() {
        val rig = Rig(hides = true)
        rig.engine.createConnection(listOf(turn))

        rig.store.setHidesAddress(false)
        rig.engine.openMeshPeer(CallMeshPeerConfig(listOf(stun, turn), sendsAudio = false, sendsVideo = false), rig.meshListener)

        assertThat(rig.configs.last().iceTransportsType).isEqualTo(PeerConnection.IceTransportsType.RELAY)
    }

    @Test
    fun `la configuration commune pose RELAY seulement en relais seul`() {
        assertThat(rtcConfiguration(listOf(turn), 2).iceTransportsType).isEqualTo(PeerConnection.IceTransportsType.ALL)
        assertThat(rtcConfiguration(listOf(turn), 2, CallIceTransport.RelayOnly).iceTransportsType)
            .isEqualTo(PeerConnection.IceTransportsType.RELAY)
        assertThrows(WebRtcError.RelayRequired::class.java) { rtcConfiguration(emptyList(), 2, CallIceTransport.RelayOnly) }
    }
}
