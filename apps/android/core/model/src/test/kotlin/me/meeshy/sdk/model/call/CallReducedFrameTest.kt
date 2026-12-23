package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * #24128 — l'appel réduit ne montre que l'image de l'autre (sa vidéo, ou son avatar) et la MIENNE quand ma caméra tourne ;
 * l'icône de partage quand je partage mon écran ; le micro coupé de l'autre, et aucun état du lien (#24308). Aucun texte.
 */
class CallReducedFrameTest {

    private fun frame(
        isVideoCall: Boolean = true,
        isPeerCameraOff: Boolean = false,
        isPeerScreenSharing: Boolean = false,
        isLocalVideoEnabled: Boolean = false,
        hasLocalVideoTrack: Boolean = true,
        isLocalVideoSuspended: Boolean = false,
        isSharingScreen: Boolean = false,
        isPeerMuted: Boolean = false,
    ) = CallReducedFrame.resolve(
        CallReducedFrame.Input(
            isVideoCall = isVideoCall,
            isPeerCameraOff = isPeerCameraOff,
            isPeerScreenSharing = isPeerScreenSharing,
            isLocalVideoEnabled = isLocalVideoEnabled,
            hasLocalVideoTrack = hasLocalVideoTrack,
            isLocalVideoSuspended = isLocalVideoSuspended,
            isSharingScreen = isSharingScreen,
            isPeerMuted = isPeerMuted,
        ),
    )

    @Test
    fun `a quiet audio call shows the correspondent's avatar and nothing else`() {
        assertThat(frame(isVideoCall = false)).isEqualTo(
            CallReducedFrame(showsPeerVideo = false, showsSelfInset = false, showsShareBadge = false, abnormal = null),
        )
    }

    @Test
    fun `the correspondent shows their video while their camera runs, their avatar once it is off`() {
        assertThat(frame().showsPeerVideo).isTrue()
        assertThat(frame(isPeerCameraOff = true).showsPeerVideo).isFalse()
    }

    @Test
    fun `a correspondent sharing their screen shows it even camera off`() {
        assertThat(frame(isPeerCameraOff = true, isPeerScreenSharing = true).showsPeerVideo).isTrue()
    }

    @Test
    fun `my camera is inset only while it really runs`() {
        assertThat(frame(isLocalVideoEnabled = true).showsSelfInset).isTrue()
        assertThat(frame(isLocalVideoEnabled = false).showsSelfInset).isFalse()
        assertThat(frame(isLocalVideoEnabled = true, hasLocalVideoTrack = false).showsSelfInset).isFalse()
        assertThat(frame(isLocalVideoEnabled = true, isLocalVideoSuspended = true).showsSelfInset).isFalse()
        assertThat(frame(isVideoCall = false, isLocalVideoEnabled = true).showsSelfInset).isFalse()
    }

    @Test
    fun `the share icon shows only while I share my screen, beside my camera if it runs`() {
        val sharing = frame(isSharingScreen = true, isLocalVideoEnabled = true)

        assertThat(sharing.showsShareBadge).isTrue()
        assertThat(sharing.showsSelfInset).isTrue()
        assertThat(frame().showsShareBadge).isFalse()
    }

    @Test
    fun `the only state icon is the correspondent's muted mic, never a link state (#24308, #25891)`() {
        assertThat(frame(isPeerMuted = true).abnormal).isEqualTo(CallStateIcon.PEER_MUTED)
        assertThat(frame(isPeerMuted = false).abnormal).isNull()
    }

    @Test
    fun `the peer's video law is one site, read by the vignette, the pill and the system window (#24160)`() {
        val cases = listOf(true, false).flatMap { video ->
            listOf(true, false).flatMap { cameraOff -> listOf(true, false).map { sharing -> Triple(video, cameraOff, sharing) } }
        }
        cases.forEach { (video, cameraOff, sharing) ->
            assertThat(CallReducedFrame.showsPeerVideo(video, cameraOff, sharing))
                .isEqualTo(frame(isVideoCall = video, isPeerCameraOff = cameraOff, isPeerScreenSharing = sharing).showsPeerVideo)
        }
        assertThat(CallReducedFrame.showsPeerVideo(isVideoCall = true, isPeerCameraOff = true, isPeerScreenSharing = true)).isTrue()
        assertThat(CallReducedFrame.showsPeerVideo(isVideoCall = true, isPeerCameraOff = true, isPeerScreenSharing = false)).isFalse()
        assertThat(CallReducedFrame.showsPeerVideo(isVideoCall = false, isPeerCameraOff = false, isPeerScreenSharing = false)).isFalse()
    }
}
