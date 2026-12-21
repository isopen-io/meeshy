package me.meeshy.sdk.call

import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
import io.mockk.verify
import org.junit.Test
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.RtpSender
import org.webrtc.RtpTransceiver
import org.webrtc.RtpTransceiver.RtpTransceiverDirection
import org.webrtc.VideoTrack
import org.webrtc.initialDirection

/** Où la caméra se pose, et d'où elle part, sur un pair déjà en ligne (audio vers vidéo et retour). */
class CallMediaSourcesUpgradeTest {

    private fun transceiver(
        type: MediaStreamTrack.MediaType,
        carrying: String? = null,
        stopped: Boolean = false,
        sender: RtpSender = mockk(relaxed = true),
        direction: RtpTransceiverDirection = RtpTransceiverDirection.RECV_ONLY,
        negotiated: RtpTransceiverDirection? = null,
    ): RtpTransceiver {
        every { sender.track() } returns carrying?.let { trackId -> mockk<MediaStreamTrack>(relaxed = true) { every { id() } returns trackId } }
        return mockk(relaxed = true) {
            every { mediaType } returns type
            every { isStopped } returns stopped
            every { this@mockk.direction } returns direction
            every { currentDirection } returns negotiated
            every { this@mockk.sender } returns sender
        }
    }

    private fun camera(trackId: String = "cam"): VideoTrack = mockk(relaxed = true) { every { id() } returns trackId }

    private fun peer(vararg transceivers: RtpTransceiver): PeerConnection =
        mockk(relaxed = true) { every { this@mockk.transceivers } returns transceivers.toList() }

    @Test
    fun `a free video transceiver is reused and set to send and receive`() {
        val sender = mockk<RtpSender>(relaxed = true)
        every { sender.setTrack(any(), false) } returns true
        val free = transceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO, sender = sender)
        val track = camera()

        val attached = LocalVideoRoute.attach(peer(free), track, "stream")

        assertThat(attached).isEqualTo(LocalVideoRoute.Placement.NeedsOffer)
        verify { sender.setTrack(track, false) }
        verify { free.setDirection(RtpTransceiverDirection.SEND_RECV) }
    }

    @Test
    fun `without a free video transceiver the track opens one`() {
        val audio = transceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_AUDIO)
        val busy = transceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO, carrying = "screen")
        val stopped = transceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO, stopped = true)
        val peer = peer(audio, busy, stopped)
        val track = camera()
        every { peer.addTrack(track, listOf("stream")) } returns mockk<RtpSender>(relaxed = true)

        assertThat(LocalVideoRoute.attach(peer, track, "stream")).isEqualTo(LocalVideoRoute.Placement.NeedsOffer)

        verify { peer.addTrack(track, listOf("stream")) }
    }

    @Test
    fun `a pair that refuses the track reports no attachment`() {
        val peer = peer()
        val track = camera()
        every { peer.addTrack(track, any<List<String>>()) } returns null

        assertThat(LocalVideoRoute.attach(peer, track, "stream")).isEqualTo(LocalVideoRoute.Placement.Failed)
    }

    @Test
    fun `leaving video empties the camera sender and keeps receiving`() {
        val sender = mockk<RtpSender>(relaxed = true)
        val own = transceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO, carrying = "cam", sender = sender)

        val detached = LocalVideoRoute.detach(peer(own), camera("cam"))

        assertThat(detached).isTrue()
        verify { sender.setTrack(null, false) }
        verify { own.setDirection(RtpTransceiverDirection.RECV_ONLY) }
    }

    @Test
    fun `leaving video when the camera was never attached asks for no offer`() {
        val other = transceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO, carrying = "screen")

        assertThat(LocalVideoRoute.detach(peer(other), camera("cam"))).isFalse()
    }

    private fun sendingLine(negotiated: RtpTransceiverDirection?, sender: RtpSender): RtpTransceiver =
        transceiver(
            MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO,
            sender = sender,
            direction = RtpTransceiverDirection.SEND_RECV,
            negotiated = negotiated,
        )

    @Test
    fun `an audio offer reserves one recvonly video line, as iOS and the web do`() {
        val peer = peer(transceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_AUDIO))
        val init = slot<RtpTransceiver.RtpTransceiverInit>()
        every { peer.addTransceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO, capture(init)) } returns mockk(relaxed = true)

        assertThat(LocalVideoRoute.reserve(peer, "stream")).isTrue()

        assertThat(init.captured.initialDirection()).isEqualTo(RtpTransceiverDirection.RECV_ONLY)
    }

    @Test
    fun `the camera on the reserved recvonly line asks for an offer, as iOS enableLocalVideo`() {
        val sender = mockk<RtpSender>(relaxed = true)
        every { sender.setTrack(any(), false) } returns true
        val reserved = transceiver(
            MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO,
            sender = sender,
            direction = RtpTransceiverDirection.RECV_ONLY,
            negotiated = RtpTransceiverDirection.INACTIVE,
        )

        assertThat(LocalVideoRoute.attach(peer(reserved), camera(), "stream")).isEqualTo(LocalVideoRoute.Placement.NeedsOffer)
        verify { reserved.setDirection(RtpTransceiverDirection.SEND_RECV) }
    }

    @Test
    fun `a second offer never reserves a second video line`() {
        val peer = peer(transceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO))

        assertThat(LocalVideoRoute.reserve(peer, "stream")).isTrue()

        verify(exactly = 0) { peer.addTransceiver(any<MediaStreamTrack.MediaType>(), any<RtpTransceiver.RtpTransceiverInit>()) }
    }

    @Test
    fun `the camera replaces the track on a line the peer accepted for sending, without an offer`() {
        val sender = mockk<RtpSender>(relaxed = true)
        every { sender.setTrack(any(), false) } returns true
        val line = sendingLine(RtpTransceiverDirection.SEND_RECV, sender)

        assertThat(LocalVideoRoute.attach(peer(line), camera(), "stream")).isEqualTo(LocalVideoRoute.Placement.Replaced)
    }

    @Test
    fun `a line we already send on (the peer answered recvonly) takes the camera without an offer`() {
        val sender = mockk<RtpSender>(relaxed = true)
        every { sender.setTrack(any(), false) } returns true
        val line = sendingLine(RtpTransceiverDirection.SEND_ONLY, sender)

        assertThat(LocalVideoRoute.attach(peer(line), camera(), "stream")).isEqualTo(LocalVideoRoute.Placement.Replaced)
    }

    @Test
    fun `a peer answering inactive falls back to the offer`() {
        val sender = mockk<RtpSender>(relaxed = true)
        every { sender.setTrack(any(), false) } returns true
        val line = sendingLine(RtpTransceiverDirection.INACTIVE, sender)

        assertThat(LocalVideoRoute.attach(peer(line), camera(), "stream")).isEqualTo(LocalVideoRoute.Placement.NeedsOffer)
    }

    @Test
    fun `a line negotiated recvonly on our side, or never negotiated, falls back to the offer`() {
        listOf(RtpTransceiverDirection.RECV_ONLY, null).forEach { negotiated ->
            val sender = mockk<RtpSender>(relaxed = true)
            every { sender.setTrack(any(), false) } returns true
            val line = sendingLine(negotiated, sender)

            assertThat(LocalVideoRoute.attach(peer(line), camera(), "stream")).isEqualTo(LocalVideoRoute.Placement.NeedsOffer)
        }
    }
}
