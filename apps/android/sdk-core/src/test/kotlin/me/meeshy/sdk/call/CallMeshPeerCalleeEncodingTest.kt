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
import org.webrtc.RtpParameters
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
 * Un lien du maillage pose sa part du débit montant dès que son émetteur vidéo a un encodage (#24291) : chez l'appelé,
 * libwebrtc ne lui en donne qu'une fois la réponse posée — la part demandée avant y est écrite, jamais perdue ; chez
 * l'appelant, elle tient à travers la réponse du membre. Comme iOS `remoteDescriptionApplied`, elle est retentée après
 * chaque description du membre.
 */
class CallMeshPeerCalleeEncodingTest {

    private val validSdp = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n"

    private class Rig(negotiatedFromStart: Boolean = false) {
        var transceiversExist = false
        var negotiated = negotiatedFromStart
        var current: RtpParameters = rtpParameters(DegradationPreference.BALANCED, listOf(rtpEncoding(null, null, null)))
        val sender: RtpSender = mockk(relaxed = true) {
            every { track() } returns null
            every { parameters } answers {
                if (negotiated) current else rtpParameters(DegradationPreference.BALANCED, emptyList())
            }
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
            every { transceivers } answers { if (transceiversExist) listOf(video) else emptyList() }
            every { setRemoteDescription(any(), any()) } answers {
                transceiversExist = true
                firstArg<SdpObserver>().onSetSuccess()
            }
            every { setLocalDescription(any(), any()) } answers {
                negotiated = true
                firstArg<SdpObserver>().onSetSuccess()
            }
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
    fun `the callee link writes the share asked before its answer once the answer is set`() = runTest {
        val rig = Rig()
        val peer = rig.openMesh()
        val share = CallVideoBudget.meshLink(encodes = 3)
        peer.applyVideoBudget(share)

        peer.setRemoteDescription(SessionDescription(SessionDescription.Type.OFFER, validSdp))
        verify(exactly = 0) { rig.sender.setParameters(any()) }
        peer.setLocalDescription(SessionDescription(SessionDescription.Type.ANSWER, "v=0"))

        val encoding = rig.current.encodings.single()
        assertThat(encoding.maxBitrateBps).isEqualTo(share.maxBitrateBps)
        assertThat(encoding.networkPriority).isEqualTo(Priority.HIGH)
    }

    @Test
    fun `a renegotiation offer on a negotiated link rewrites its share as soon as it is applied`() = runTest {
        val rig = Rig(negotiatedFromStart = true)
        val peer = rig.openMesh()
        val share = CallVideoBudget.meshLink(encodes = 3)
        peer.applyVideoBudget(share)

        peer.setRemoteDescription(SessionDescription(SessionDescription.Type.OFFER, validSdp))

        assertThat(rig.current.encodings.single().maxBitrateBps).isEqualTo(share.maxBitrateBps)
        verify(exactly = 0) { rig.mesh.setLocalDescription(any(), any()) }
    }
}
