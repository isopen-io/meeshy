package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #24160 — les vecteurs d'iOS `CallReducedFormTests` : une seule forme réduite, des passages élastiques et forcés. */
class CallReducedFormTest {
    private val vignette = DockRect(x = 280f, y = 300f, width = 96f, height = 160f)
    private val band = DockRect(x = 0f, y = 59f, width = 402f, height = 64f)

    @Test
    fun `reducing a video goes to the vignette, an audio to the pill`() {
        assertThat(CallReducedForm.reducedMode(isVideo = true)).isEqualTo(CallReducedShape.Vignette)
        assertThat(CallReducedForm.reducedMode(isVideo = false)).isEqualTo(CallReducedShape.Pill)
    }

    @Test
    fun `nothing changes until the vignette touches the top edge`() {
        assertThat(CallReducedForm.dockProgress(300f)).isEqualTo(0f)
        assertThat(CallReducedForm.dockProgress(20f)).isEqualTo(0f)
        assertThat(CallReducedForm.dockProgress(0f)).isEqualTo(0f)
    }

    @Test
    fun `the forced push past the top is what morphs it`() {
        assertThat(CallReducedForm.dockProgress(-CallDockMorph.DOCK_COURSE_DP / 2)).isWithin(0.001f).of(0.5f)
        assertThat(CallReducedForm.dockProgress(-CallDockMorph.DOCK_COURSE_DP)).isEqualTo(1f)
        assertThat(CallReducedForm.dockProgress(-200f)).isEqualTo(1f)
        assertThat(CallDockMorph.DOCK_COURSE_DP).isEqualTo(48f)
    }

    @Test
    fun `a forced push or a sharp flick docks, merely touching the edge does not`() {
        assertThat(CallReducedForm.vignetteRelease(topEdge = -48f, predictedTopEdge = -48f)).isEqualTo(CallVignetteRelease.Dock)
        assertThat(CallReducedForm.vignetteRelease(topEdge = -47f, predictedTopEdge = -47f)).isEqualTo(CallVignetteRelease.Stay)
        assertThat(CallReducedForm.vignetteRelease(topEdge = 40f, predictedTopEdge = -160f)).isEqualTo(CallVignetteRelease.Dock)
        assertThat(CallReducedForm.vignetteRelease(topEdge = 40f, predictedTopEdge = -159f)).isEqualTo(CallVignetteRelease.Stay)
        assertThat(CallReducedForm.vignetteRelease(topEdge = 0f, predictedTopEdge = 0f)).isEqualTo(CallVignetteRelease.Stay)
    }

    @Test
    fun `the finger leads the vignette to the top edge, then it resists`() {
        assertThat(CallReducedForm.elasticVerticalTranslation(-80f, room = 100f)).isEqualTo(-80f)
        assertThat(CallReducedForm.elasticVerticalTranslation(40f, room = 100f)).isEqualTo(40f)
        val past = CallReducedForm.elasticVerticalTranslation(-200f, room = 100f)
        assertThat(past).isLessThan(-100f)
        assertThat(past).isGreaterThan(-200f)
    }

    @Test
    fun `the rubber band grows less and less and never passes its dimension`() {
        val a = CallElastic.rubberBand(50f, dimension = 120f)
        val b = CallElastic.rubberBand(100f, dimension = 120f)
        assertThat(a).isGreaterThan(0f)
        assertThat(b - a).isLessThan(a)
        assertThat(CallElastic.rubberBand(100_000f, dimension = 120f)).isLessThan(120f)
        assertThat(CallElastic.rubberBand(-5f, dimension = 120f)).isEqualTo(0f)
    }

    @Test
    fun `the pill follows downward with resistance and ignores upward`() {
        assertThat(CallReducedForm.pillPullOffset(-40f)).isEqualTo(0f)
        assertThat(CallReducedForm.pillPullOffset(100f)).isGreaterThan(0f)
        assertThat(CallReducedForm.pillPullOffset(100f)).isLessThan(100f)
    }

    @Test
    fun `detaching the pill takes a long pull or a sharp flick`() {
        assertThat(CallReducedForm.pillRelease(translation = 160f, predicted = 160f)).isEqualTo(CallPillRelease.Undock)
        assertThat(CallReducedForm.pillRelease(translation = 159f, predicted = 159f)).isEqualTo(CallPillRelease.Settle)
        assertThat(CallReducedForm.pillRelease(translation = 40f, predicted = 240f)).isEqualTo(CallPillRelease.Undock)
        assertThat(CallReducedForm.pillRelease(translation = 40f, predicted = 239f)).isEqualTo(CallPillRelease.Settle)
        assertThat(CallReducedForm.pillRelease(translation = -10f, predicted = 400f)).isEqualTo(CallPillRelease.Settle)
    }

    @Test
    fun `the morph frame is the vignette at zero, the band at one, and between in the middle`() {
        assertThat(CallDockMorph.frame(vignette, band, 0f)).isEqualTo(vignette)
        assertThat(CallDockMorph.frame(vignette, band, 1f)).isEqualTo(band)
        assertThat(CallDockMorph.frame(vignette, band, -1f)).isEqualTo(vignette)
        assertThat(CallDockMorph.frame(vignette, band, 2f)).isEqualTo(band)
        assertThat(CallDockMorph.frame(vignette, band, 0.5f)).isEqualTo(DockRect(140f, 179.5f, 249f, 112f))
    }

    @Test
    fun `the corner radius goes from the vignette to the band`() {
        assertThat(CallDockMorph.cornerRadius(18f, 0f, 0f)).isEqualTo(18f)
        assertThat(CallDockMorph.cornerRadius(18f, 0f, 0.5f)).isEqualTo(9f)
        assertThat(CallDockMorph.cornerRadius(18f, 0f, 1f)).isEqualTo(0f)
    }

    @Test
    fun `the two faces never overlap`() {
        assertThat(CallDockMorph.bandFaceOpacity(0.5f)).isEqualTo(0f)
        assertThat(CallDockMorph.bandFaceOpacity(0.75f)).isWithin(0.001f).of(0.5f)
        assertThat(CallDockMorph.bandFaceOpacity(1f)).isEqualTo(1f)
        assertThat(CallDockMorph.vignetteFaceOpacity(0.25f)).isEqualTo(1f)
        assertThat(CallDockMorph.vignetteFaceOpacity(0.375f)).isWithin(0.001f).of(0.5f)
        assertThat(CallDockMorph.vignetteFaceOpacity(0.5f)).isEqualTo(0f)
        (0..100).map { it / 100f }.forEach {
            assertThat(minOf(CallDockMorph.vignetteFaceOpacity(it), CallDockMorph.bandFaceOpacity(it))).isEqualTo(0f)
        }
    }

    @Test
    fun `at the undock threshold the pulled pill already is the vignette`() {
        val undocking = CallReducedForm.pillPullOffset(CallReducedForm.UNDOCK_COURSE_DP)
        assertThat(CallDockMorph.pullProgress(0f)).isEqualTo(0f)
        assertThat(CallDockMorph.pullProgress(undocking)).isWithin(0.001f).of(1f)
        assertThat(CallDockMorph.pullProgress(undocking / 2)).isWithin(0.001f).of(0.5f)
        assertThat(CallDockMorph.pullProgress(undocking * 3)).isEqualTo(1f)
    }

    @Test
    fun `a pill drag reads its axis once, down pulls, sideways folds`() {
        assertThat(CallPillDragAxis.of(dx = 2f, dy = 10f)).isEqualTo(CallPillDragAxis.Pull)
        assertThat(CallPillDragAxis.of(dx = 10f, dy = 2f)).isEqualTo(CallPillDragAxis.Swipe)
        assertThat(CallPillDragAxis.of(dx = 2f, dy = -10f)).isEqualTo(CallPillDragAxis.Swipe)
    }
}
