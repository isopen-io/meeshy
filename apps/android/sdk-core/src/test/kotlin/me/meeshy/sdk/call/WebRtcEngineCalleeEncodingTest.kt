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
import org.webrtc.rtpEncoding
import org.webrtc.rtpParameters

/**
 * L'appelé règle son débit audio et son encodage vidéo dès que l'offre a créé ses émetteurs, avant sa réponse (iOS
 * `WebRTCSenderEncoding` : appliqué dès la configuration, #24291) ; ce que libwebrtc n'a pas encore pu écrire est
 * rejoué quand la réponse est posée, jamais perdu.
 */
class WebRtcEngineCalleeEncodingTest {

    private val validSdp = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n"

    private class Line(type: MediaStreamTrack.MediaType, encodings: List<RtpParameters.Encoding>) {
        var current = rtpParameters(DegradationPreference.BALANCED, encodings)
        val sender: RtpSender = mockk(relaxed = true) {
            every { track() } returns null
            every { parameters } answers { current }
            every { setParameters(any()) } answers {
                current = firstArg()
                true
            }
        }
        val transceiver: RtpTransceiver = mockk(relaxed = true) {
            every { mediaType } returns type
            every { direction } returns RtpTransceiverDirection.SEND_RECV
            every { sender } returns this@Line.sender
            every { isStopped } returns false
        }
        val encoding: RtpParameters.Encoding get() = current.encodings.single()
    }

    private class Rig(audioEncodings: List<RtpParameters.Encoding>) {
        val audio = Line(MediaStreamTrack.MediaType.MEDIA_TYPE_AUDIO, audioEncodings)
        val video = Line(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO, listOf(rtpEncoding(null, null, null)))
        var offered = false
        val peer: PeerConnection = mockk(relaxed = true) {
            every { transceivers } answers { if (offered) listOf(audio.transceiver, video.transceiver) else emptyList() }
            every { setRemoteDescription(any(), any()) } answers {
                offered = true
                firstArg<SdpObserver>().onSetSuccess()
            }
            every { setLocalDescription(any(), any()) } answers { firstArg<SdpObserver>().onSetSuccess() }
        }
        val factory: PeerConnectionFactory = mockk(relaxed = true) {
            every { createAudioSource(any()) } returns mockk<AudioSource>(relaxed = true)
            every { createAudioTrack(any(), any()) } returns mockk<AudioTrack>(relaxed = true)
            every { createPeerConnection(any<PeerConnection.RTCConfiguration>(), any<PeerConnection.Observer>()) } returns peer
        }
        val engine = WebRtcEngine(
            appContext = mockk<Context>(relaxed = true),
            stackProvider = { WebRtcStack(InertEglBase(), factory) },
            activityGate = CallActivityGate(),
        )
    }

    @Test
    fun `the callee writes its audio ceiling and camera budget when the offer arrives, before its answer is set`() = runTest {
        val rig = Rig(listOf(rtpEncoding(null, null, null)))
        rig.engine.createConnection(emptyList())
        rig.engine.setAudioMaxBitrate(24_000)
        rig.engine.setCameraVideoBudget(CallVideoBudget.meshLink(encodes = 1))

        rig.engine.setRemoteDescription(SessionDescription(SessionDescription.Type.OFFER, validSdp))

        assertThat(rig.audio.encoding.maxBitrateBps).isEqualTo(24_000)
        assertThat(rig.audio.encoding.networkPriority).isEqualTo(Priority.HIGH)
        assertThat(rig.video.encoding.maxBitrateBps).isEqualTo(CallVideoBudget.meshLink(encodes = 1).maxBitrateBps)
        verify(exactly = 0) { rig.peer.setLocalDescription(any(), any()) }
    }

    @Test
    fun `a setting libwebrtc could not write before the answer is replayed once the answer is set`() = runTest {
        val rig = Rig(emptyList())
        rig.engine.createConnection(emptyList())
        rig.engine.setAudioMaxBitrate(24_000)
        rig.engine.setRemoteDescription(SessionDescription(SessionDescription.Type.OFFER, validSdp))
        assertThat(rig.audio.current.encodings).isEmpty()

        rig.audio.current = rtpParameters(DegradationPreference.BALANCED, listOf(rtpEncoding(null, null, null)))
        rig.engine.setLocalDescription(SessionDescription(SessionDescription.Type.ANSWER, "v=0"))

        assertThat(rig.audio.encoding.maxBitrateBps).isEqualTo(24_000)
    }
}
