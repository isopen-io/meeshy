package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class CallCameraInterruptionLawTest {
    private fun lost(
        video: Boolean = true,
        cameraOn: Boolean = true,
        hold: Boolean = false,
        suspended: Boolean = false,
        interrupted: Boolean = false,
    ) = CallCameraInterruptionLaw.onLost(video, cameraOn, hold, suspended, interrupted)

    private fun recovery(
        hold: Boolean = false,
        hidden: Boolean = false,
        interrupted: Boolean = true,
        restarted: Boolean = true,
    ) = CallCameraInterruptionLaw.onRecovery(onHold = hold, hidden = hidden, interrupted = interrupted, restarted = restarted)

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
    fun `a loss while the app already stopped the camera is kept but not announced twice`() {
        assertThat(lost(suspended = true)).isEqualTo(CallCameraReaction.SuspendSilently)
    }

    @Test
    fun `an interruption then a recovery gives two announcements in order`() {
        assertThat(listOf(lost(), recovery()))
            .containsExactly(CallCameraReaction.Suspend, CallCameraReaction.Resume).inOrder()
    }

    @Test
    fun `a recovery on hold never announces an active camera and waits for the end of the hold`() {
        assertThat(recovery(hold = true)).isEqualTo(CallCameraReaction.Defer)
    }

    @Test
    fun `a failed recovery on hold does not fall back to audio during the other call`() {
        assertThat(recovery(hold = true, restarted = false)).isEqualTo(CallCameraReaction.Defer)
    }

    @Test
    fun `a recovery that ends while the call is hidden never announces an active camera and waits for its return`() {
        assertThat(recovery(hidden = true)).isEqualTo(CallCameraReaction.Defer)
    }

    @Test
    fun `a failed recovery while the call is hidden does not fall back to audio`() {
        assertThat(recovery(hidden = true, restarted = false)).isEqualTo(CallCameraReaction.Defer)
    }

    @Test
    fun `the camera is reopened once it is free again, the call visible and not on hold`() {
        assertThat(CallCameraInterruptionLaw.mayRetry(cameraAvailable = true, visible = true, onHold = false)).isTrue()
    }

    @Test
    fun `a camera still held by another application is not reopened`() {
        assertThat(CallCameraInterruptionLaw.mayRetry(cameraAvailable = false, visible = true, onHold = false)).isFalse()
    }

    @Test
    fun `a hidden call waits for its return to the foreground before reopening the camera`() {
        assertThat(CallCameraInterruptionLaw.mayRetry(cameraAvailable = true, visible = false, onHold = false)).isFalse()
    }

    @Test
    fun `a call on hold never reopens the camera`() {
        assertThat(CallCameraInterruptionLaw.mayRetry(cameraAvailable = true, visible = true, onHold = true)).isFalse()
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
