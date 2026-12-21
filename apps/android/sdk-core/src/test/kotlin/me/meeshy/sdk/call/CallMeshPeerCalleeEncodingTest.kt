package me.meeshy.sdk.call

import android.content.Context
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.CallVideoBudget
import org.junit.Test
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.IceCandidate
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.Priority
import org.webrtc.RtpParameters.DegradationPreference
import org.webrtc.RtpSender
import org.webrtc.RtpTransceiver
import org.webrtc.RtpTransceiver.RtpTransceiverDirection
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.VideoTrack
import org.webrtc.rtpEncoding
import org.webrtc.rtpParameters

/**
 * L'appelé d'un lien du maillage règle son encodeur vidéo dès que l'offre du membre a créé son émetteur, pas une fois
 * sa réponse posée (iOS `P2PWebRTCClient+SenderEncoding` : appliqué dès la configuration, #24291) : les premières
 * secondes sur liaison lente ne partent pas à l'encodage par défaut.
 */
class CallMeshPeerCalleeEncodingTest {

    private val validSdp = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n"

    private class Rig {
        var current = rtpParameters(DegradationPreference.BALANCED, listOf(rtpEncoding(null, null, null)))
        var offered = false
        val sender: RtpSender = mockk(relaxed = true) {
            every { track() } returns null
            every { parameters } answers { current }
            every { setParameters(any()) } answers {
                current = firstArg()
                true
            }
        }
        val video: RtpTransceiver = mockk(relaxed = true) {
            every { mediaType } returns MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO
            every { direction } returns RtpTransceiverDirection.RECV_ONLY
            every { sender } returns this@Rig.sender
        }
        val mesh: PeerConnection = mockk(relaxed = true) {
            every { transceivers } answers { if (offered) listOf(video) else emptyList() }
            every { setRemoteDescription(any(), any()) } answers {
                offered = true
                firstArg<SdpObserver>().onSetSuccess()
            }
            every { setLocalDescription(any(), any()) } answers { firstArg<SdpObserver>().onSetSuccess() }
        }
        val factory: PeerConnectionFactory = mockk(relaxed = true) {
            every { createAudioSource(any()) } returns mockk<AudioSource>(relaxed = true)
            every { createAudioTrack(any(), any()) } returns mockk<AudioTrack>(relaxed = true)
            every { createPeerConnection(any<PeerConnection.RTCConfiguration>(), any<PeerConnection.Observer>()) } returnsMany
                listOf(mockk<PeerConnection>(relaxed = true), mesh)
        }
        val engine = WebRtcEngine(
            appContext = mockk<Context>(relaxed = true),
            stackProvider = { WebRtcStack(InertEglBase(), factory) },
            activityGate = CallActivityGate(),
        )
        val listener = object : CallMeshPeerListener {
            override fun onIceCandidate(candidate: IceCandidate) = Unit
            override fun onConnectionChange(state: PeerConnection.PeerConnectionState) = Unit
            override fun onRemoteVideo(track: VideoTrack) = Unit
        }

        fun openMesh(): CallMeshPeer {
            engine.createConnection(emptyList())
            return engine.openMeshPeer(CallMeshPeerConfig(emptyList(), sendsAudio = true, sendsVideo = false), listener)
        }
    }

    @Test
    fun `the callee link writes its video encoding as soon as the offer creates its sender, before its answer is set`() = runTest {
        val rig = Rig()
        val peer = rig.openMesh()
        val share = CallVideoBudget.meshLink(encodes = 3)
        peer.applyVideoBudget(share)

        peer.setRemoteDescription(SessionDescription(SessionDescription.Type.OFFER, validSdp))

        val encoding = rig.current.encodings.single()
        assertThat(encoding.maxBitrateBps).isEqualTo(share.maxBitrateBps)
        assertThat(encoding.networkPriority).isEqualTo(Priority.HIGH)
        verify(exactly = 0) { rig.mesh.setLocalDescription(any(), any()) }
    }

    @Test
    fun `an answer from the member leaves the caller link encoding to its own local description`() = runTest {
        val rig = Rig()
        val peer = rig.openMesh()
        peer.applyVideoBudget(CallVideoBudget.meshLink(encodes = 3))

        peer.setRemoteDescription(SessionDescription(SessionDescription.Type.ANSWER, validSdp))

        verify(exactly = 0) { rig.sender.setParameters(any()) }
    }
}
