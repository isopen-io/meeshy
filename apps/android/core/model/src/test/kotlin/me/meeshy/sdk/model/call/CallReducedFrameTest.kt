package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * #24128 — l'appel réduit ne montre que l'image de l'autre (sa vidéo, ou son avatar) et la MIENNE quand ma caméra tourne ;
 * l'icône de partage quand je partage mon écran ; un seul badge d'état anormal. Aucun texte.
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
        isReconnecting: Boolean = false,
        isSignalingDegraded: Boolean = false,
        isPeerMuted: Boolean = false,
        isNetworkLost: Boolean = false,
    ) = CallReducedFrame.resolve(
        CallReducedFrame.Input(
            isVideoCall = isVideoCall,
            isPeerCameraOff = isPeerCameraOff,
            isPeerScreenSharing = isPeerScreenSharing,
            isLocalVideoEnabled = isLocalVideoEnabled,
            hasLocalVideoTrack = hasLocalVideoTrack,
            isLocalVideoSuspended = isLocalVideoSuspended,
            isSharingScreen = isSharingScreen,
            isReconnecting = isReconnecting,
            isSignalingDegraded = isSignalingDegraded,
            isPeerMuted = isPeerMuted,
            isNetworkLost = isNetworkLost,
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
    fun `a lost network is the badge, ahead of every other state and of the reconnection it replaces`() {
        assertThat(frame(isNetworkLost = true).abnormal).isEqualTo(CallStateIcon.NETWORK_LOST)
        assertThat(frame(isNetworkLost = true, isReconnecting = true).abnormal).isEqualTo(CallStateIcon.NETWORK_LOST)
        assertThat(frame(isNetworkLost = true, isSignalingDegraded = true, isPeerMuted = true).abnormal).isEqualTo(CallStateIcon.NETWORK_LOST)
        assertThat(frame(isNetworkLost = false, isSignalingDegraded = true).abnormal).isEqualTo(CallStateIcon.SIGNALING_DEGRADED)
    }

    @Test
    fun `one abnormal badge at a time, the most serious first`() {
        assertThat(frame(isReconnecting = true, isSignalingDegraded = true, isPeerMuted = true).abnormal).isEqualTo(CallStateIcon.RECONNECTING)
        assertThat(frame(isSignalingDegraded = true, isPeerMuted = true).abnormal).isEqualTo(CallStateIcon.SIGNALING_DEGRADED)
        assertThat(frame(isPeerMuted = true).abnormal).isEqualTo(CallStateIcon.PEER_MUTED)
    }
}
