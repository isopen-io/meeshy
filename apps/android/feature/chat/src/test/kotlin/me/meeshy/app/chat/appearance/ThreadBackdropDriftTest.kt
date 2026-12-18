package me.meeshy.app.chat.appearance

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.appearance.AppearanceTilePlan
import org.junit.Test

/** #24363 — la distance défilée du fil, mesurée par une ancre visible, que la tuile droite suit au quart. */
class ThreadBackdropDriftTest {

    private fun anchors(vararg pairs: Pair<String, Int>): List<ThreadScrollAnchor> = pairs.map { (key, offset) -> ThreadScrollAnchor(key, offset) }

    @Test
    fun `the first frame has nothing to compare and moves nothing`() {
        assertThat(ThreadScrollDistance.upwardDelta(null, anchors("m1" to 0), reverseLayout = true)).isEqualTo(0)
    }

    @Test
    fun `in a top down list, content that moves up yields a positive distance`() {
        val before = ThreadScrollAnchor("m3", 120)
        assertThat(ThreadScrollDistance.upwardDelta(before, anchors("m3" to 80, "m4" to 200), reverseLayout = false)).isEqualTo(40)
    }

    @Test
    fun `in the bottom anchored thread, reading older messages moves the content down, a negative distance`() {
        // Sous reverseLayout les décalages se comptent depuis le BAS : remonter vers l'ancien les fait DÉCROÎTRE.
        val before = ThreadScrollAnchor("m1", 30)
        assertThat(ThreadScrollDistance.upwardDelta(before, anchors("m1" to -10, "m2" to 150), reverseLayout = true)).isEqualTo(-40)
    }

    @Test
    fun `a new message arriving at the bottom pushes the thread up, a positive distance`() {
        val before = ThreadScrollAnchor("m1", 0)
        assertThat(ThreadScrollDistance.upwardDelta(before, anchors("m0" to 0, "m1" to 64), reverseLayout = true)).isEqualTo(64)
    }

    @Test
    fun `an anchor that left the screen in one frame (a far jump) moves nothing`() {
        val before = ThreadScrollAnchor("m1", 0)
        assertThat(ThreadScrollDistance.upwardDelta(before, anchors("m80" to 0, "m81" to 90), reverseLayout = true)).isEqualTo(0)
        assertThat(ThreadScrollDistance.upwardDelta(before, emptyList(), reverseLayout = true)).isEqualTo(0)
    }

    @Test
    fun `the drift accumulates the frames and the tile wraps every period`() {
        val drift = ThreadBackdropDrift()
        drift.advance(300)
        drift.advance(-100)
        drift.advance(0)
        assertThat(drift.distancePx).isEqualTo(200f)
        assertThat(AppearanceTilePlan.driftOffset(drift.distancePx.toDouble(), periodPx = 40.0)).isEqualTo(-10.0)
    }
}
