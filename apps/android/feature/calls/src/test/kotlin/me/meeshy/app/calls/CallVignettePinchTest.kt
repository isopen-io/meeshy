package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.CallVignetteSize
import me.meeshy.sdk.model.call.CallVignetteTier
import org.junit.Test

/** #26108 — le porteur du pincement : la taille en direct, puis le palier où le lâcher la pose. */
class CallVignettePinchTest {

    @Test
    fun `at rest it has the dimensions of the chosen tier`() {
        val pinch = CallVignettePinch()

        assertThat(pinch.progress).isNull()
        assertThat(pinch.dimensions(CallVignetteTier.MEDIUM))
            .isEqualTo(CallVignetteSize.dimensions(CallVignetteTier.MEDIUM))
    }

    @Test
    fun `pinched, it grows live from the tier it started at`() {
        val pinch = CallVignettePinch()

        pinch.pinch(CallVignetteTier.SMALL, scale = 1.125f)

        assertThat(pinch.progress).isEqualTo(0.5f)
        assertThat(pinch.dimensions(CallVignetteTier.SMALL).width).isEqualTo(105f)
    }

    @Test
    fun `released, it gives the nearest tier and forgets the pinch`() {
        val pinch = CallVignettePinch()
        pinch.pinch(CallVignetteTier.SMALL, scale = 1.25f)

        val tier = pinch.commit(CallVignetteTier.SMALL, velocity = 0f)

        assertThat(tier).isEqualTo(CallVignetteTier.MEDIUM)
        assertThat(pinch.progress).isNull()
    }

    @Test
    fun `dropped, the pinch changes nothing`() {
        val pinch = CallVignettePinch()
        pinch.pinch(CallVignetteTier.SMALL, scale = 1.25f)

        pinch.drop()

        assertThat(pinch.progress).isNull()
    }
}
