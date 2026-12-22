package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class CallCameraInterruptionLawTest {
    private fun lost(
        video: Boolean = true,
        cameraOn: Boolean = true,
        hold: Boolean = false,
        interrupted: Boolean = false,
    ) = CallCameraInterruptionLaw.onLost(video, cameraOn, hold, interrupted)

    private fun recovery(hold: Boolean = false, interrupted: Boolean = true, restarted: Boolean = true) =
        CallCameraInterruptionLaw.onRecovery(hold, interrupted, restarted)

    @Test
    fun `a camera removed during a video call is suspended and announced`() {
        assertThat(lost()).isEqualTo(CallCameraReaction.Suspend)
    }

    @Test
    fun `a camera the user turned off says nothing`() {
        assertThat(lost(cameraOn = false)).isEqualTo(CallCameraReaction.Ignore)
    }

    @Test
    fun `an audio call says nothing`() {
        assertThat(lost(video = false)).isEqualTo(CallCameraReaction.Ignore)
    }

    @Test
    fun `a second fault of the same episode is ignored`() {
        assertThat(lost(interrupted = true)).isEqualTo(CallCameraReaction.Ignore)
    }

    @Test
    fun `on hold the loss is kept but never announced`() {
        assertThat(lost(hold = true)).isEqualTo(CallCameraReaction.SuspendSilently)
    }

    @Test
    fun `an interruption then a recovery gives two announcements in order`() {
        assertThat(listOf(lost(), recovery()))
            .containsExactly(CallCameraReaction.Suspend, CallCameraReaction.Resume).inOrder()
    }

    @Test
    fun `a recovery on hold never announces an active camera`() {
        assertThat(recovery(hold = true)).isEqualTo(CallCameraReaction.ResumeSilently)
    }

    @Test
    fun `a failed recovery falls back to audio`() {
        assertThat(recovery(restarted = false)).isEqualTo(CallCameraReaction.FallBackToAudio)
    }

    @Test
    fun `a recovery without a prior interruption is ignored`() {
        assertThat(recovery(interrupted = false)).isEqualTo(CallCameraReaction.Ignore)
    }
}
