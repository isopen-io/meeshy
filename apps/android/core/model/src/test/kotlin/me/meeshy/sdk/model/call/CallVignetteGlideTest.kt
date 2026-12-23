package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #19701 — une seule vignette, qui glisse avec élan puis se pose au bord le plus proche. */
class CallVignetteGlideTest {
    private val bounds = CallVignetteGlide.Bounds(minX = 36f, maxX = 800f, minY = 36f, maxY = 1500f)

    @Test
    fun `released slowly, it lands at the nearest edge where the finger left it`() {
        val landing = CallVignetteGlide.landing(700f, 500f, 0f, 0f, bounds, maxGlide = 960f)
        assertThat(landing).isEqualTo(CallVignetteGlide.Landing(800f, 500f))
    }

    @Test
    fun `flung toward the other edge, its momentum carries it there`() {
        assertThat(CallVignetteGlide.landing(600f, 500f, 0f, 0f, bounds, 960f).x).isEqualTo(800f)
        assertThat(CallVignetteGlide.landing(600f, 500f, -2_000f, 0f, bounds, 960f).x).isEqualTo(36f)
    }

    @Test
    fun `a violent fling is bounded on each axis`() {
        assertThat(CallVignetteGlide.glide(100f, 100_000f, 960f)).isEqualTo(1_060f)
        assertThat(CallVignetteGlide.glide(100f, -100_000f, 960f)).isEqualTo(-860f)
    }

    @Test
    fun `it never lands off screen vertically`() {
        assertThat(CallVignetteGlide.landing(700f, 1_400f, 0f, 9_000f, bounds, 960f).y).isEqualTo(1_500f)
        assertThat(CallVignetteGlide.landing(700f, 50f, 0f, -9_000f, bounds, 960f).y).isEqualTo(36f)
    }

    private fun boundsFor(tier: CallVignetteTier, density: Float = 1f): CallVignetteGlide.Bounds {
        val dims = CallVignetteSize.dimensions(tier)
        return CallVignetteGlide.bounds(
            containerWidth = 400f * density,
            containerHeight = 800f * density,
            width = dims.width * density,
            height = dims.height * density,
            margin = CallVignetteSize.EDGE_MARGIN_DP * density,
            headerBand = CallReducedForm.DOCK_ZONE_DP * density,
        )
    }

    @Test
    fun `its upper bound leaves the header band free, whatever its size`() {
        assertThat(CallReducedForm.DOCK_ZONE_DP).isEqualTo(56f)
        CallVignetteTier.values().forEach { tier ->
            val dims = CallVignetteSize.dimensions(tier)
            assertThat(boundsFor(tier, density = 3f)).isEqualTo(
                CallVignetteGlide.Bounds(
                    minX = 60f,
                    maxX = (400f - dims.width - 20f) * 3f,
                    minY = 168f,
                    maxY = (800f - dims.height - 20f) * 3f,
                ),
            )
        }
    }

    @Test
    fun `flung upward, it lands under the header at the three sizes`() {
        CallVignetteTier.values().forEach { tier ->
            val bounds = boundsFor(tier)
            val landing = CallVignetteGlide.landing(bounds.maxX, 300f, 0f, -9_000f, bounds, 320f)
            assertThat(landing.y).isEqualTo(56f)
        }
    }

    @Test
    fun `a place remembered above the band is brought back under it`() {
        assertThat(boundsFor(CallVignetteTier.SMALL).clampY(0f)).isEqualTo(56f)
        assertThat(boundsFor(CallVignetteTier.SMALL).clampY(300f)).isEqualTo(300f)
        assertThat(boundsFor(CallVignetteTier.SMALL).clampY(5_000f)).isEqualTo(620f)
    }

    @Test
    fun `in a window too short for it, the header still wins over the bottom`() {
        val bounds = CallVignetteGlide.bounds(400f, 250f, 160f, 284f, margin = 20f, headerBand = 56f)
        assertThat(bounds.maxY).isEqualTo(56f)
        assertThat(bounds.clampY(0f)).isEqualTo(56f)
    }

    @Test
    fun `the vignette pulled out of the band aims at the place where it will rest, never in the header`() {
        val short = CallVignetteGlide.bounds(400f, 400f, 90f, 160f, margin = 20f, headerBand = CallReducedForm.DOCK_ZONE_DP)
        val pulledOut = CallReducedForm.UNDOCKED_VERTICAL_FRACTION * 400f
        assertThat(short.rest(trailing = true, y = pulledOut)).isEqualTo(CallVignetteGlide.Landing(290f, 56f))
        assertThat(short.rest(trailing = false, y = 150f)).isEqualTo(CallVignetteGlide.Landing(20f, 150f))
    }

    @Test
    fun `a pill swiped far enough either way collapses into the vignette`() {
        assertThat(CallVignetteGlide.collapses(79f)).isFalse()
        assertThat(CallVignetteGlide.collapses(80f)).isTrue()
        assertThat(CallVignetteGlide.collapses(-120f)).isTrue()
    }
}
