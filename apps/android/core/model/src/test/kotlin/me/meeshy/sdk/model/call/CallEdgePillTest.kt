package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.CallEdgePill.Edge
import org.junit.Test

/** #24349 — la pilule de bord : mêmes vecteurs qu'iOS (`CallEdgePillTests`), en dp. */
class CallEdgePillTest {
    private val width = 402f
    private val tolerance = 0.001f

    @Test
    fun `the pill is 104 by 36 with a fully round end`() {
        assertThat(CallEdgePill.WIDTH_DP).isEqualTo(104f)
        assertThat(CallEdgePill.HEIGHT_DP).isEqualTo(36f)
        assertThat(CallEdgePill.CORNER_RADIUS_DP).isEqualTo(18f)
    }

    @Test
    fun `overshoot is how far the vignette goes past the nearest side`() {
        assertThat(CallEdgePill.overshoot(left = 280f, width = 96f, containerWidth = width).amount).isEqualTo(0f)
        assertThat(CallEdgePill.overshoot(330f, 96f, width)).isEqualTo(CallEdgePill.Overshoot(Edge.TRAILING, 24f))
        assertThat(CallEdgePill.overshoot(-30f, 96f, width)).isEqualTo(CallEdgePill.Overshoot(Edge.LEADING, 30f))
    }

    @Test
    fun `the finger carries the push up to half of the morph, never further`() {
        assertThat(CallEdgePill.pushProgress(0f)).isEqualTo(0f)
        assertThat(CallEdgePill.pushProgress(CallEdgePill.PUSH_COURSE_DP / 2)).isWithin(tolerance).of(CallEdgePill.FINGER_SHARE / 2)
        assertThat(CallEdgePill.pushProgress(CallEdgePill.PUSH_COURSE_DP)).isEqualTo(CallEdgePill.FINGER_SHARE)
        assertThat(CallEdgePill.pushProgress(CallEdgePill.PUSH_COURSE_DP * 4)).isEqualTo(CallEdgePill.FINGER_SHARE)
    }

    @Test
    fun `forced 28 past the edge or flicked at it, the vignette becomes the pill, grazing it does not`() {
        assertThat(CallEdgePill.becomesPill(28f, 0f)).isTrue()
        assertThat(CallEdgePill.becomesPill(27f, 0f)).isFalse()
        assertThat(CallEdgePill.becomesPill(4f, 160f)).isTrue()
        assertThat(CallEdgePill.becomesPill(10f, 40f)).isFalse()
    }

    @Test
    fun `a slow push stopped by the screen edge reaches the pill`() {
        val left = 292f
        val pushed = left + (width - (left + 45f + 15f))
        val overshoot = CallEdgePill.overshoot(pushed, 90f, width).amount
        assertThat(CallEdgePill.becomesPill(overshoot, overshoot)).isTrue()
    }

    @Test
    fun `at release, the side passed is the pill's edge, else the side it is flicked at`() {
        val pushed = CallEdgePill.Overshoot(Edge.TRAILING, 30f)
        assertThat(CallEdgePill.entry(now = pushed, predicted = pushed)).isEqualTo(Edge.TRAILING)
        val flickedLeft = CallEdgePill.entry(
            now = CallEdgePill.Overshoot(Edge.TRAILING, 0f),
            predicted = CallEdgePill.Overshoot(Edge.LEADING, 200f),
        )
        assertThat(flickedLeft).isEqualTo(Edge.LEADING)
    }

    @Test
    fun `a flick the other way does not carry a vignette already past an edge`() {
        val entry = CallEdgePill.entry(
            now = CallEdgePill.Overshoot(Edge.TRAILING, 10f),
            predicted = CallEdgePill.Overshoot(Edge.LEADING, 300f),
        )
        assertThat(entry).isNull()
    }

    @Test
    fun `a soft release short of both courses keeps the vignette`() {
        val entry = CallEdgePill.entry(
            now = CallEdgePill.Overshoot(Edge.TRAILING, 10f),
            predicted = CallEdgePill.Overshoot(Edge.TRAILING, 120f),
        )
        assertThat(entry).isNull()
    }

    @Test
    fun `the pill sticks to its edge, centred on the finger, and stays in the safe zone`() {
        val right = CallEdgePill.frame(Edge.TRAILING, centerY = 400f, containerWidth = width, containerHeight = 874f, safeTop = 62f, safeBottom = 34f)
        assertThat(right).isEqualTo(DockRect(width - 104f, 382f, 104f, 36f))
        assertThat(CallEdgePill.frame(Edge.LEADING, 400f, width, 874f, 62f, 34f).x).isEqualTo(0f)
        assertThat(CallEdgePill.frame(Edge.LEADING, 10f, width, 874f, 62f, 34f).y).isEqualTo(62f)
        val low = CallEdgePill.frame(Edge.LEADING, 2_000f, width, 874f, 62f, 34f)
        assertThat(low.y + low.height).isEqualTo(874f - 34f)
    }

    @Test
    fun `only the travel that leaves the edge counts, and 72 or a flick returns the vignette`() {
        assertThat(CallEdgePill.away(-50f, Edge.TRAILING)).isEqualTo(50f)
        assertThat(CallEdgePill.away(50f, Edge.TRAILING)).isEqualTo(0f)
        assertThat(CallEdgePill.away(50f, Edge.LEADING)).isEqualTo(50f)
        assertThat(CallEdgePill.away(-50f, Edge.LEADING)).isEqualTo(0f)
        assertThat(CallEdgePill.pullOffProgress(CallEdgePill.PULL_OFF_COURSE_DP / 2)).isWithin(tolerance).of(CallEdgePill.FINGER_SHARE / 2)
        assertThat(CallEdgePill.pullOffProgress(1_000f)).isEqualTo(CallEdgePill.FINGER_SHARE)
        assertThat(CallEdgePill.leavesEdge(72f, 0f)).isTrue()
        assertThat(CallEdgePill.leavesEdge(71f, 0f)).isFalse()
        assertThat(CallEdgePill.leavesEdge(10f, 160f)).isTrue()
        assertThat(CallEdgePill.leavesEdge(10f, 20f)).isFalse()
    }

    @Test
    fun `the corners are square against the edge and round inside`() {
        val trailing = CallEdgePill.corners(Edge.TRAILING, vignetteRadius = 20f, progress = 1f)
        assertThat(trailing).isEqualTo(CallEdgeCorners(topLeft = 18f, topRight = 0f, bottomRight = 0f, bottomLeft = 18f))
        val leading = CallEdgePill.corners(Edge.LEADING, 20f, 1f)
        assertThat(leading).isEqualTo(CallEdgeCorners(topLeft = 0f, topRight = 18f, bottomRight = 18f, bottomLeft = 0f))
    }

    @Test
    fun `each corner travels to its own value during the morph`() {
        assertThat(CallEdgePill.corners(Edge.TRAILING, 20f, 0f)).isEqualTo(CallEdgeCorners(20f, 20f, 20f, 20f))
        val half = CallEdgePill.corners(Edge.TRAILING, 20f, 0.5f)
        assertThat(half.topRight).isWithin(tolerance).of(10f)
        assertThat(half.topLeft).isWithin(tolerance).of(19f)
    }

    @Test
    fun `the morph pose is the vignette at zero, the pill at one, a shape in between`() {
        val vignette = DockRect(290f, 500f, 96f, 160f)
        val pill = DockRect(298f, 562f, 104f, 36f)
        assertThat(CallEdgePill.pose(vignette, pill, 0f)).isEqualTo(vignette)
        assertThat(CallEdgePill.pose(vignette, pill, 1f)).isEqualTo(pill)
        assertThat(CallEdgePill.pose(vignette, pill, 0.5f)).isEqualTo(DockRect(294f, 531f, 100f, 98f))
    }

    @Test
    fun `the morph is bounded when the spring overshoots`() {
        val vignette = DockRect(0f, 0f, 90f, 160f)
        val pill = DockRect(10f, 10f, 104f, 36f)
        assertThat(CallEdgePill.pose(vignette, pill, 1.3f)).isEqualTo(pill)
        assertThat(CallEdgePill.corners(Edge.LEADING, 20f, 1.3f)).isEqualTo(CallEdgePill.corners(Edge.LEADING, 20f, 1f))
    }
}
