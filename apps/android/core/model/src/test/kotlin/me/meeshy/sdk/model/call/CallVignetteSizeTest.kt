package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #24472 — trois tailles par pincement, marge 20, action d'accessibilité : les valeurs d'iOS. */
class CallVignetteSizeTest {
    @Test
    fun `three tiers at 9 by 16 like iOS`() {
        assertThat(CallVignetteSize.dimensions(CallVignetteTier.SMALL)).isEqualTo(CallVignetteSize.Dimensions(90f, 160f))
        assertThat(CallVignetteSize.dimensions(CallVignetteTier.MEDIUM)).isEqualTo(CallVignetteSize.Dimensions(120f, 213f))
        assertThat(CallVignetteSize.dimensions(CallVignetteTier.LARGE)).isEqualTo(CallVignetteSize.Dimensions(160f, 284f))
    }

    @Test
    fun `margin is 20 and corner 20`() {
        assertThat(CallVignetteSize.EDGE_MARGIN_DP).isEqualTo(20f)
        assertThat(CallVignetteSize.CORNER_RADIUS_DP).isEqualTo(20f)
    }

    @Test
    fun `interpolation lands between adjacent tiers and clamps`() {
        assertThat(CallVignetteSize.interpolated(0.5f)).isEqualTo(CallVignetteSize.Dimensions(105f, 186.5f))
        assertThat(CallVignetteSize.interpolated(-3f)).isEqualTo(CallVignetteSize.dimensions(CallVignetteTier.SMALL))
        assertThat(CallVignetteSize.interpolated(9f)).isEqualTo(CallVignetteSize.dimensions(CallVignetteTier.LARGE))
        assertThat(CallVignetteSize.interpolated(2f)).isEqualTo(CallVignetteSize.dimensions(CallVignetteTier.LARGE))
    }

    @Test
    fun `a pinch of 25 percent crosses one tier, no pinch stays put`() {
        assertThat(CallVignetteSize.progress(CallVignetteTier.SMALL, 1f)).isEqualTo(0f)
        assertThat(CallVignetteSize.progress(CallVignetteTier.SMALL, 1.25f)).isEqualTo(1f)
        assertThat(CallVignetteSize.progress(CallVignetteTier.MEDIUM, 0.75f)).isEqualTo(0f)
        assertThat(CallVignetteSize.progress(CallVignetteTier.LARGE, 3f)).isEqualTo(2f)
    }

    @Test
    fun `release rounds to the nearest tier, a quick gesture biases half a tier`() {
        assertThat(CallVignetteSize.nextTier(0.4f, 0f)).isEqualTo(CallVignetteTier.SMALL)
        assertThat(CallVignetteSize.nextTier(0.6f, 0f)).isEqualTo(CallVignetteTier.MEDIUM)
        assertThat(CallVignetteSize.nextTier(0.2f, 2f)).isEqualTo(CallVignetteTier.MEDIUM)
        assertThat(CallVignetteSize.nextTier(0.9f, -2f)).isEqualTo(CallVignetteTier.SMALL)
        assertThat(CallVignetteSize.nextTier(1.9f, 2f)).isEqualTo(CallVignetteTier.LARGE)
    }

    @Test
    fun `the accessibility action steps one tier and stops at the bounds`() {
        assertThat(CallVignetteSize.stepped(CallVignetteTier.SMALL, increment = true)).isEqualTo(CallVignetteTier.MEDIUM)
        assertThat(CallVignetteSize.stepped(CallVignetteTier.LARGE, increment = false)).isEqualTo(CallVignetteTier.MEDIUM)
        assertThat(CallVignetteSize.stepped(CallVignetteTier.LARGE, increment = true)).isNull()
        assertThat(CallVignetteSize.stepped(CallVignetteTier.SMALL, increment = false)).isNull()
    }
}
