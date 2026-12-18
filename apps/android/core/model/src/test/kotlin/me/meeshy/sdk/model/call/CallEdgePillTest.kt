package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.CallEdgePill.Edge
import org.junit.Test

/** #24472 — contre un bord à 28 dp la vignette devient pastille 104×36, tirée à 72 dp elle revient (iOS `CallEdgePill`). */
class CallEdgePillTest {
    @Test
    fun `the pill is 104 by 36 with a fully round end`() {
        assertThat(CallEdgePill.WIDTH_DP).isEqualTo(104f)
        assertThat(CallEdgePill.HEIGHT_DP).isEqualTo(36f)
        assertThat(CallEdgePill.CORNER_RADIUS_DP).isEqualTo(18f)
    }

    @Test
    fun `overshoot reads the nearest edge and how far the vignette is past it`() {
        assertThat(CallEdgePill.overshoot(left = -30f, width = 90f, containerWidth = 400f)).isEqualTo(CallEdgePill.Overshoot(Edge.LEADING, 30f))
        assertThat(CallEdgePill.overshoot(left = 340f, width = 90f, containerWidth = 400f)).isEqualTo(CallEdgePill.Overshoot(Edge.TRAILING, 30f))
        assertThat(CallEdgePill.overshoot(left = 100f, width = 90f, containerWidth = 400f).amount).isEqualTo(0f)
    }

    @Test
    fun `pushed 28 past the edge it becomes a pill, 27 does not, a hard flick decides alone`() {
        assertThat(CallEdgePill.becomesPill(28f, 0f)).isTrue()
        assertThat(CallEdgePill.becomesPill(27f, 0f)).isFalse()
        assertThat(CallEdgePill.becomesPill(0f, 160f)).isTrue()
        assertThat(CallEdgePill.becomesPill(0f, 159f)).isFalse()
    }

    @Test
    fun `pulled 72 away from its edge the pill returns, 71 does not`() {
        assertThat(CallEdgePill.leavesEdge(72f, 0f)).isTrue()
        assertThat(CallEdgePill.leavesEdge(71f, 0f)).isFalse()
        assertThat(CallEdgePill.leavesEdge(0f, 160f)).isTrue()
    }

    @Test
    fun `away counts only the travel that leaves the edge`() {
        assertThat(CallEdgePill.away(50f, Edge.LEADING)).isEqualTo(50f)
        assertThat(CallEdgePill.away(-50f, Edge.LEADING)).isEqualTo(0f)
        assertThat(CallEdgePill.away(-50f, Edge.TRAILING)).isEqualTo(50f)
        assertThat(CallEdgePill.away(50f, Edge.TRAILING)).isEqualTo(0f)
    }

    @Test
    fun `the pill sticks to its edge and stays in the safe zone`() {
        assertThat(CallEdgePill.topLeft(Edge.LEADING, 300f, 400f, 800f)).isEqualTo(0f to 282f)
        assertThat(CallEdgePill.topLeft(Edge.TRAILING, 300f, 400f, 800f)).isEqualTo(296f to 282f)
        assertThat(CallEdgePill.topLeft(Edge.TRAILING, 5f, 400f, 800f, safeTop = 24f).second).isEqualTo(24f)
        assertThat(CallEdgePill.topLeft(Edge.TRAILING, 9_000f, 400f, 800f, safeBottom = 30f).second).isEqualTo(734f)
    }
}
