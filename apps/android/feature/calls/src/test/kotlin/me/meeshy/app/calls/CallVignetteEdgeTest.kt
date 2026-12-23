package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import me.meeshy.sdk.model.call.CallEdgePill
import me.meeshy.sdk.model.call.CallEdgePill.Edge
import me.meeshy.sdk.model.call.CallVignettePlacement
import me.meeshy.sdk.model.call.DockRect
import me.meeshy.ui.theme.MeeshyMotion
import org.junit.Test

/** #24349 — l'état de la pilule de bord porté par la vignette : poussée, jet, retrait et forme du moment, en dp. */
class CallVignetteEdgeTest {
    private val width = 320f
    private val height = 640f
    private val vignette = 90f

    private fun resting() = CallVignetteEdge(CallVignettePlacement(trailing = true))

    private fun pinned(trailing: Boolean = true) = CallVignetteEdge(CallVignettePlacement(trailing = trailing, onEdge = true))

    @Test
    fun `the placement it is restored from says whether it is a pill and against which edge`() {
        assertThat(resting().onEdge).isFalse()
        assertThat(resting().progress).isEqualTo(0f)
        val leading = pinned(trailing = false)
        assertThat(leading.onEdge).isTrue()
        assertThat(leading.edge).isEqualTo(Edge.LEADING)
        assertThat(leading.progress).isEqualTo(1f)
    }

    @Test
    fun `pushed past the left side, the vignette takes that edge and the finger carries half the morph`() {
        val edge = resting()

        val progress = edge.pushed(leftDp = -CallEdgePill.PUSH_COURSE_DP, widthDp = vignette, containerWidthDp = width, isDocking = false)

        assertThat(edge.edge).isEqualTo(Edge.LEADING)
        assertThat(progress).isEqualTo(CallEdgePill.FINGER_SHARE)
    }

    @Test
    fun `while it docks into the top band, the side push does not morph it`() {
        val progress = resting().pushed(leftDp = width, widthDp = vignette, containerWidthDp = width, isDocking = true)

        assertThat(progress).isEqualTo(0f)
    }

    @Test
    fun `forced past an edge, it becomes the pill against that edge`() {
        val edge = resting()

        val entered = edge.enters(leftDp = width - vignette + 30f, projectedLeftDp = width - vignette + 30f, widthDp = vignette, containerWidthDp = width)

        assertThat(entered).isTrue()
        assertThat(edge.onEdge).isTrue()
        assertThat(edge.edge).isEqualTo(Edge.TRAILING)
    }

    @Test
    fun `flicked at the far edge, it becomes the pill there without reaching it`() {
        val edge = resting()

        val entered = edge.enters(leftDp = 100f, projectedLeftDp = -200f, widthDp = vignette, containerWidthDp = width)

        assertThat(entered).isTrue()
        assertThat(edge.edge).isEqualTo(Edge.LEADING)
    }

    @Test
    fun `grazing an edge leaves it a vignette`() {
        val edge = resting()

        val entered = edge.enters(leftDp = width - vignette + 10f, projectedLeftDp = width - vignette + 20f, widthDp = vignette, containerWidthDp = width)

        assertThat(entered).isFalse()
        assertThat(edge.onEdge).isFalse()
    }

    @Test
    fun `only the pull away from its edge undoes the pill`() {
        val edge = pinned()

        assertThat(edge.pulled(travelledDp = 40f)).isEqualTo(1f)
        assertThat(edge.pulled(travelledDp = -CallEdgePill.PULL_OFF_COURSE_DP)).isEqualTo(1f - CallEdgePill.FINGER_SHARE)
    }

    @Test
    fun `pulled 72 off its edge or flicked inward, the pill is the vignette again`() {
        val pulled = pinned()
        assertThat(pulled.leaves(travelledDp = -72f, projectedDp = -72f)).isTrue()
        assertThat(pulled.onEdge).isFalse()

        val flicked = pinned()
        assertThat(flicked.leaves(travelledDp = -20f, projectedDp = -300f)).isTrue()
        assertThat(flicked.onEdge).isFalse()
    }

    @Test
    fun `a short pull or a slide along the edge keeps the pill`() {
        val edge = pinned()

        assertThat(edge.leaves(travelledDp = -40f, projectedDp = -60f)).isFalse()
        assertThat(edge.onEdge).isTrue()
        assertThat(edge.leaves(travelledDp = 0f, projectedDp = 0f)).isFalse()
    }

    @Test
    fun `the pill stands against its edge, at the vignette's height, inside the safe zone`() {
        val edge = pinned()

        val atRest = edge.pose(DockRect(210f, 200f, vignette, 160f), width, height)
        assertThat(atRest).isEqualTo(DockRect(width - CallEdgePill.WIDTH_DP, 262f, CallEdgePill.WIDTH_DP, CallEdgePill.HEIGHT_DP))

        val dragged = edge.pose(DockRect(210f, -500f, vignette, 160f), width, height)
        assertThat(dragged.y).isEqualTo(0f)
        val low = edge.pose(DockRect(210f, 5_000f, vignette, 160f), width, height)
        assertThat(low.y + low.height).isEqualTo(height)
    }

    @Test
    fun `with reduced motion, the morph is set where it lands without a spring`() {
        val edge = resting()

        edge.morphTo(CoroutineScope(Dispatchers.Unconfined), 1f, MeeshyMotion.callDock(), reduceMotion = true)

        assertThat(edge.progress).isEqualTo(1f)
    }

    @Test
    fun `a vignette at rest keeps its own frame`() {
        val frame = DockRect(210f, 200f, vignette, 160f)

        assertThat(resting().pose(frame, width, height)).isEqualTo(frame)
    }
}
