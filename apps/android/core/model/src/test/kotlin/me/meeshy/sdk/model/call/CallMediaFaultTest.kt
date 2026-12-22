package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** The reason a media fault writes into the network journal — iOS `CallMediaFaultFeed.reason(stage:error:)`, 120 characters at most. */
class CallMediaFaultTest {

    @Test
    fun `a reason names the stage then what the media stack said`() {
        assertThat(CallMediaFault.reason("camera", "Camera in use")).isEqualTo("camera: Camera in use")
    }

    @Test
    fun `a missing description leaves the stage alone`() {
        assertThat(CallMediaFault.reason("camera", null)).isEqualTo("camera")
        assertThat(CallMediaFault.reason("camera", "  ")).isEqualTo("camera")
    }

    @Test
    fun `a reason never exceeds 120 characters`() {
        val reason = CallMediaFault.reason("camera", "x".repeat(500))
        assertThat(reason).hasLength(120)
        assertThat(reason).startsWith("camera: xxx")
    }
}
