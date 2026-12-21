package me.meeshy.sdk.call

import android.content.Context
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.CallVideoBudget
import org.junit.After
import org.junit.Before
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
import timber.log.Timber

/**
 * Chez l'appelé, libwebrtc ne donne d'encodage à ses émetteurs qu'une fois SA réponse posée (iOS #24288, PR #24289 :
 * « encodings array empty » après l'offre). Le débit audio, la priorité réseau et le plafond vidéo demandés avant
 * attendent donc la réponse et y sont écrits, jamais perdus ; le journal de l'appelé le dit (#24291).
 */
class WebRtcEngineCalleeEncodingTest {

    private val validSdp = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n"

    private val journal = mutableListOf<String>()
    private val tree = object : Timber.Tree() {
        override fun log(priority: Int, tag: String?, message: String, t: Throwable?) {
            journal += message
        }
    }

    @Before
    fun plant() {
        Timber.plant(tree)
    }

    @After
    fun uproot() {
        Timber.uproot(tree)
    }

    /** Un émetteur comme libwebrtc le sert à l'appelé : sans encodage tant que la description locale manque. */
    private class Line(type: MediaStreamTrack.MediaType, private val negotiated: () -> Boolean) {
        var current: RtpParameters = rtpParameters(DegradationPreference.BALANCED, listOf(rtpEncoding(null, null, null)))
        val sender: RtpSender = mockk(relaxed = true) {
            every { track() } returns null
            every { parameters } answers {
                if (negotiated()) current else rtpParameters(DegradationPreference.BALANCED, emptyList())
            }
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

    private class Rig {
        var offered = false
        var answered = false
        val audio = Line(MediaStreamTrack.MediaType.MEDIA_TYPE_AUDIO) { answered }
        val video = Line(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO) { answered }
        val peer: PeerConnection = mockk(relaxed = true) {
            every { transceivers } answers { if (offered) listOf(audio.transceiver, video.transceiver) else emptyList() }
            every { setRemoteDescription(any(), any()) } answers {
                offered = true
                firstArg<SdpObserver>().onSetSuccess()
            }
            every { setLocalDescription(any(), any()) } answers {
                answered = true
                firstArg<SdpObserver>().onSetSuccess()
            }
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

        suspend fun receiveOffer(sdp: String) {
            engine.createConnection(emptyList())
            engine.setAudioMaxBitrate(24_000)
            engine.setCameraVideoBudget(CallVideoBudget.meshLink(encodes = 1))
            engine.setRemoteDescription(SessionDescription(SessionDescription.Type.OFFER, sdp))
        }
    }

    @Test
    fun `nothing is written on the callee senders while its answer is not set`() = runTest {
        val rig = Rig()

        rig.receiveOffer(validSdp)

        verify(exactly = 0) { rig.audio.sender.setParameters(any()) }
        verify(exactly = 0) { rig.video.sender.setParameters(any()) }
        assertThat(journal).contains("Call sender: audio bitrate deferred, no encoding before the local description")
    }

    @Test
    fun `the audio ceiling and camera budget asked before the answer are written once the answer is set`() = runTest {
        val rig = Rig()
        rig.receiveOffer(validSdp)

        rig.engine.setLocalDescription(SessionDescription(SessionDescription.Type.ANSWER, "v=0"))

        assertThat(rig.audio.encoding.maxBitrateBps).isEqualTo(24_000)
        assertThat(rig.audio.encoding.minBitrateBps).isEqualTo(16_000)
        assertThat(rig.audio.encoding.networkPriority).isEqualTo(Priority.HIGH)
        assertThat(rig.video.encoding.maxBitrateBps).isEqualTo(CallVideoBudget.meshLink(encodes = 1).maxBitrateBps)
        assertThat(rig.video.encoding.networkPriority).isEqualTo(Priority.HIGH)
        assertThat(journal).contains("Call sender: audio bitrate applied (max=24000 bps, min=16000 bps, priority=high)")
    }
}
