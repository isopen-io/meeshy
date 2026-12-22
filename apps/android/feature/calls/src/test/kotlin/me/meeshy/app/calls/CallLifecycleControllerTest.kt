package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class CallLifecycleControllerTest {

    private class Rig(var pip: Boolean = false) {
        val captures = mutableListOf<Boolean>()
        val announced = mutableListOf<Boolean>()
        var fellBack = 0
        val controller = CallLifecycleController(
            inPictureInPicture = { pip },
            setCapture = { captures += it },
            announceVideo = { announced += it },
            fallBackToAudio = { fellBack++ },
        )
    }

    @Test
    fun `going to the background stops the camera and tells the peer`() {
        val rig = Rig()

        rig.controller.onAppState(foreground = false, isVideoCall = true, userCameraOn = true)

        assertThat(rig.captures).containsExactly(false)
        assertThat(rig.announced).containsExactly(false)
    }

    @Test
    fun `coming back restarts the camera and tells the peer`() {
        val rig = Rig()
        rig.controller.onAppState(foreground = false, isVideoCall = true, userCameraOn = true)

        rig.controller.onAppState(foreground = true, isVideoCall = true, userCameraOn = true)

        assertThat(rig.captures).containsExactly(false, true).inOrder()
        assertThat(rig.announced).containsExactly(false, true).inOrder()
    }

    @Test
    fun `the picture in picture window keeps the camera on`() {
        val rig = Rig(pip = true)

        rig.controller.onAppState(foreground = false, isVideoCall = true, userCameraOn = true)

        assertThat(rig.captures).isEmpty()
        assertThat(rig.announced).isEmpty()
    }

    @Test
    fun `a camera the user turned off is not touched by the app state`() {
        val rig = Rig()

        rig.controller.onAppState(foreground = false, isVideoCall = true, userCameraOn = false)
        rig.controller.onAppState(foreground = true, isVideoCall = true, userCameraOn = false)

        assertThat(rig.captures).isEmpty()
    }

    @Test
    fun `a user choice made while suspended forgets the suspension`() {
        val rig = Rig()
        rig.controller.onAppState(foreground = false, isVideoCall = true, userCameraOn = true)
        rig.controller.reset()

        rig.controller.onAppState(foreground = true, isVideoCall = true, userCameraOn = true)

        assertThat(rig.captures).containsExactly(false)
    }

    @Test
    fun `on hold the app state says nothing and the replay after the hold resumes a camera the app had stopped`() {
        val rig = Rig()
        rig.controller.onAppState(foreground = false, isVideoCall = true, userCameraOn = true)

        rig.controller.onAppState(foreground = true, isVideoCall = true, userCameraOn = true, onHold = true)
        assertThat(rig.captures).containsExactly(false)

        rig.controller.reevaluate(isVideoCall = true, userCameraOn = true)
        assertThat(rig.captures).containsExactly(false, true).inOrder()
    }

    @Test
    fun `a suspension adopted from a hold is resumed when the app returns`() {
        val rig = Rig()
        rig.controller.onAppState(foreground = false, isVideoCall = true, userCameraOn = true, onHold = true)
        assertThat(rig.controller.isHidden).isTrue()

        rig.controller.adoptSuspension()
        rig.controller.onAppState(foreground = true, isVideoCall = true, userCameraOn = true)

        assertThat(rig.controller.isSuspended).isFalse()
        assertThat(rig.captures).containsExactly(true)
        assertThat(rig.announced).containsExactly(true)
    }

    @Test
    fun `a camera removed by the system stops the capture and tells the peer`() {
        val rig = Rig()

        assertThat(rig.controller.onCameraLost(isVideoCall = true, userCameraOn = true, onHold = false)).isTrue()

        assertThat(rig.captures).containsExactly(false)
        assertThat(rig.announced).containsExactly(false)
    }

    @Test
    fun `a camera the user turned off is not announced when the system removes it`() {
        val rig = Rig()

        rig.controller.onCameraLost(isVideoCall = true, userCameraOn = false, onHold = false)

        assertThat(rig.captures).isEmpty()
        assertThat(rig.announced).isEmpty()
    }

    @Test
    fun `a removal then a recovery announces off then on, in order`() {
        val rig = Rig()
        rig.controller.onCameraLost(isVideoCall = true, userCameraOn = true, onHold = false)

        rig.controller.onCameraRecovery(restarted = true, onHold = false)

        assertThat(rig.announced).containsExactly(false, true).inOrder()
        assertThat(rig.controller.isInterrupted).isFalse()
    }

    @Test
    fun `a removal while on hold announces nothing and the recovery never says the camera is active`() {
        val rig = Rig()
        rig.controller.onCameraLost(isVideoCall = true, userCameraOn = true, onHold = true)

        rig.controller.onCameraRecovery(restarted = true, onHold = true)

        assertThat(rig.announced).isEmpty()
    }

    @Test
    fun `a camera back during a hold stops again and waits for the end of the hold`() {
        val rig = Rig()
        rig.controller.onCameraLost(isVideoCall = true, userCameraOn = true, onHold = false)

        val settled = rig.controller.onCameraRecovery(restarted = true, onHold = true)

        assertThat(settled).isFalse()
        assertThat(rig.captures).containsExactly(false, false).inOrder()
        assertThat(rig.announced).containsExactly(false)
        assertThat(rig.controller.isInterrupted).isTrue()
        assertThat(rig.fellBack).isEqualTo(0)
    }

    @Test
    fun `a camera back while the app went to the background stops again and waits for its return`() {
        val rig = Rig()
        rig.controller.onCameraLost(isVideoCall = true, userCameraOn = true, onHold = false)
        rig.controller.onAppState(foreground = false, isVideoCall = true, userCameraOn = true)

        val settled = rig.controller.onCameraRecovery(restarted = true, onHold = false)

        assertThat(settled).isFalse()
        assertThat(rig.captures).containsExactly(false, false).inOrder()
        assertThat(rig.announced).containsExactly(false)
        assertThat(rig.controller.isInterrupted).isTrue()
        assertThat(rig.fellBack).isEqualTo(0)
    }

    @Test
    fun `a camera back in the picture in picture window is announced`() {
        val rig = Rig(pip = true)
        rig.controller.onCameraLost(isVideoCall = true, userCameraOn = true, onHold = false)
        rig.controller.onAppState(foreground = false, isVideoCall = true, userCameraOn = true)

        val settled = rig.controller.onCameraRecovery(restarted = true, onHold = false)

        assertThat(settled).isTrue()
        assertThat(rig.announced).containsExactly(false, true).inOrder()
    }

    @Test
    fun `a recovery after the hold says the camera is active again`() {
        val rig = Rig()
        rig.controller.onCameraLost(isVideoCall = true, userCameraOn = true, onHold = false)
        rig.controller.onCameraRecovery(restarted = true, onHold = true)

        val settled = rig.controller.onCameraRecovery(restarted = true, onHold = false)

        assertThat(settled).isTrue()
        assertThat(rig.announced).containsExactly(false, true).inOrder()
    }

    @Test
    fun `a camera removed while the app was backgrounded is suspended again by the next background once recovered`() {
        val rig = Rig()
        rig.controller.onAppState(foreground = false, isVideoCall = true, userCameraOn = true)
        rig.controller.onCameraLost(isVideoCall = true, userCameraOn = true, onHold = false)
        rig.controller.onAppState(foreground = true, isVideoCall = true, userCameraOn = true)
        rig.controller.onCameraRecovery(restarted = true, onHold = false)

        rig.controller.onAppState(foreground = false, isVideoCall = true, userCameraOn = true)

        assertThat(rig.announced).containsExactly(false, true, false).inOrder()
        assertThat(rig.controller.isSuspended).isTrue()
    }

    @Test
    fun `a failed recovery falls back to audio and announces no active camera`() {
        val rig = Rig()
        rig.controller.onCameraLost(isVideoCall = true, userCameraOn = true, onHold = false)

        rig.controller.onCameraRecovery(restarted = false, onHold = false)

        assertThat(rig.fellBack).isEqualTo(1)
        assertThat(rig.announced).containsExactly(false)
    }

    @Test
    fun `the app coming back to the foreground does not relight a camera the system removed`() {
        val rig = Rig()
        rig.controller.onCameraLost(isVideoCall = true, userCameraOn = true, onHold = false)

        rig.controller.onAppState(foreground = false, isVideoCall = true, userCameraOn = true)
        rig.controller.onAppState(foreground = true, isVideoCall = true, userCameraOn = true)

        assertThat(rig.captures).containsExactly(false)
        assertThat(rig.announced).containsExactly(false)
    }

    @Test
    fun `a user choice made while the camera is removed forgets the interruption`() {
        val rig = Rig()
        rig.controller.onCameraLost(isVideoCall = true, userCameraOn = true, onHold = false)
        rig.controller.reset()

        rig.controller.onCameraRecovery(restarted = true, onHold = false)

        assertThat(rig.announced).containsExactly(false)
    }
}
