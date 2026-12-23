package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.CallDockMorph
import me.meeshy.sdk.model.call.CallReducedForm
import me.meeshy.sdk.model.call.DockRect
import org.junit.Test

/** #24160 — le glissé de la vignette lu en dp : le doigt la mène au bord haut, puis la poussée en fait le bandeau. */
class CallVignetteDockingTest {

    @Test
    fun `below the top edge the vignette follows the finger and nothing morphs`() {
        val push = CallVignetteDocking.push(fingerTopDp = 40f, startTopDp = 300f, dockAllowed = true)
        assertThat(push).isEqualTo(CallVignettePush(shownTopDp = 40f, dockProgress = 0f))
    }

    @Test
    fun `past the top edge it resists and starts becoming the band`() {
        val push = CallVignetteDocking.push(fingerTopDp = -24f, startTopDp = 100f, dockAllowed = true)
        val expectedTop = 100f + CallReducedForm.elasticVerticalTranslation(-124f, room = 100f)
        assertThat(push.shownTopDp).isWithin(0.001f).of(expectedTop)
        assertThat(push.shownTopDp).isGreaterThan(-24f)
        assertThat(push.dockProgress).isWithin(0.001f).of(CallReducedForm.dockProgress(-24f))
    }

    @Test
    fun `when docking is not offered the finger leads alone and nothing morphs`() {
        val push = CallVignetteDocking.push(fingerTopDp = -80f, startTopDp = 100f, dockAllowed = false)
        assertThat(push).isEqualTo(CallVignettePush(shownTopDp = -80f, dockProgress = 0f))
    }

    @Test
    fun `a forced push or a sharp flick docks, a pinch or a refused dock never does`() {
        val forced = -CallDockMorph.DOCK_COURSE_DP
        assertThat(CallVignetteDocking.docks(forced, velocityYDp = 0f, dockAllowed = true, pinched = false)).isTrue()
        assertThat(CallVignetteDocking.docks(forced + 1f, velocityYDp = 0f, dockAllowed = true, pinched = false)).isFalse()
        val flick = -(CallDockMorph.FLICK_COURSE_DP + 40f) / CallInAppBannerRule.FLICK_HORIZON_SECONDS
        assertThat(CallVignetteDocking.docks(40f, velocityYDp = flick, dockAllowed = true, pinched = false)).isTrue()
        assertThat(CallVignetteDocking.docks(forced, velocityYDp = 0f, dockAllowed = true, pinched = true)).isFalse()
        assertThat(CallVignetteDocking.docks(forced, velocityYDp = 0f, dockAllowed = false, pinched = false)).isFalse()
    }

    @Test
    fun `the morph aims at the measured band, else the expected one, and is absent at rest`() {
        val vignette = DockRect(x = 280f, y = 300f, width = 96f, height = 160f)
        assertThat(CallVignetteDocking.morphFrame(vignette, containerWidthDp = 400f, bandHeightDp = 70f, progress = 0f)).isNull()
        val docked = CallVignetteDocking.morphFrame(vignette, containerWidthDp = 400f, bandHeightDp = 70f, progress = 1f)
        assertThat(docked?.height).isEqualTo(70f)
        assertThat(docked?.width).isLessThan(400f)
        val unmeasured = CallVignetteDocking.morphFrame(vignette, containerWidthDp = 400f, bandHeightDp = null, progress = 1f)
        assertThat(unmeasured?.height).isEqualTo(CallBandGeometry.FALLBACK_HEIGHT_DP)
    }
}
