package me.meeshy.sdk.call

import android.content.Context
import android.content.pm.PackageManager
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import org.junit.Test
import org.webrtc.AudioSource
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory

/**
 * A camera that will not start reaches the network journal like iOS `WebRTCService` reports it (#13728): the video asked
 * at the opening under `local-media.video`, the camera asked in the middle of the call under `camera`.
 */
class WebRtcEngineMediaFaultTest {

    private class Rig {
        val reported = mutableListOf<Pair<String, String?>>()
        val peer: PeerConnection = mockk(relaxed = true)
        val factory: PeerConnectionFactory = mockk(relaxed = true) {
            every { createAudioSource(any()) } returns mockk<AudioSource>(relaxed = true)
            every { createPeerConnection(any<PeerConnection.RTCConfiguration>(), any<PeerConnection.Observer>()) } returns peer
        }
        val context: Context = mockk(relaxed = true) {
            every { checkSelfPermission(any()) } returns PackageManager.PERMISSION_DENIED
        }
        val engine = WebRtcEngine(
            appContext = context,
            stackProvider = { WebRtcStack(InertEglBase(), factory) },
            activityGate = CallActivityGate(),
            mediaFaults = CallMediaFaultReporting { stage, description -> reported += stage to description },
        )
    }

    @Test
    fun `a video call whose camera is refused journals the refusal under the local media stage`() {
        val rig = Rig()

        rig.engine.createConnection(emptyList(), enableVideo = true)

        assertThat(rig.reported).containsExactly("local-media.video" to "camera permission denied")
    }

    @Test
    fun `an audio call opens without any fault`() {
        val rig = Rig()

        rig.engine.createConnection(emptyList(), enableVideo = false)

        assertThat(rig.reported).isEmpty()
    }

    @Test
    fun `taking the ringing peer with a refused camera journals the refusal once`() {
        val rig = Rig()
        rig.engine.createWarmConnection(emptyList())

        rig.engine.commitWarmConnection(enableVideo = true)

        assertThat(rig.reported).containsExactly("local-media.video" to "camera permission denied")
    }

    @Test
    fun `turning the camera on in the middle of the call journals why it did not start`() {
        val rig = Rig()
        rig.engine.createConnection(emptyList(), enableVideo = false)

        rig.engine.upgradeToVideo()

        assertThat(rig.reported).containsExactly("camera" to "camera permission denied")
    }

    @Test
    fun `the self preview before the call journals nothing`() {
        val rig = Rig()

        rig.engine.startSelfPreview()

        assertThat(rig.reported).isEmpty()
    }
}
