package me.meeshy.sdk.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** The camera's own incidents reach the network journal's fault relay; its first frame does not. */
class CallCameraEventsFaultTest {

    private val reported = mutableListOf<Pair<String, String?>>()
    private val events = CallCameraEvents(CallMediaFaultReporting { stage, description -> reported += stage to description })

    @Test
    fun `a lost, failing or frozen camera is reported under the camera stage`() {
        events.onCameraDisconnected()
        events.onCameraError("Camera in use")
        events.onCameraFreezed("Camera failure.")

        assertThat(reported).containsExactly(
            "camera" to "disconnected",
            "camera" to "Camera in use",
            "camera" to "Camera failure.",
        ).inOrder()
    }

    @Test
    fun `an error the camera does not word is still reported`() {
        events.onCameraError(null)
        events.onCameraFreezed(null)

        assertThat(reported).containsExactly("camera" to "error", "camera" to "freezed").inOrder()
    }

    @Test
    fun `the camera opening, closing or giving its first frame is no fault`() {
        events.onCameraOpening("0")
        events.onFirstFrameAvailable()
        events.onCameraClosed()

        assertThat(reported).isEmpty()
    }
}
