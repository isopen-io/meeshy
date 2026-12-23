package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import me.meeshy.sdk.model.call.DockRect
import org.junit.Test

/** #26108 — le porteur de la poussée vers le bandeau : son avancée, son repli et son arrivée. */
class CallVignetteBandPushTest {
    private var docked = 0

    private fun band() = CallVignetteBandPush(CoroutineScope(Dispatchers.Unconfined))

    private val vignette = DockRect(210f, -48f, 90f, 160f)

    @Test
    fun `at rest there is no intermediate frame and the vignette is not even read`() {
        var read = false

        val frame = band().frame(containerWidthDp = 320f) { read = true; vignette }

        assertThat(frame).isNull()
        assertThat(read).isFalse()
    }

    @Test
    fun `it says when the push crosses the point of no return, both ways`() {
        val band = band()

        assertThat(band.crosses(CallVignettePush(shownTopDp = -48f, dockProgress = 1f))).isTrue()
        runBlocking { band.follow(1f) }
        assertThat(band.crosses(CallVignettePush(shownTopDp = -48f, dockProgress = 1f))).isFalse()
        assertThat(band.crosses(CallVignettePush(shownTopDp = 0f, dockProgress = 0.5f))).isTrue()
    }

    @Test
    fun `pushed, it takes a frame on the way to the band`() {
        val band = band()
        runBlocking { band.follow(1f) }

        assertThat(band.progress).isEqualTo(1f)
        assertThat(band.frame(containerWidthDp = 320f) { vignette })
            .isEqualTo(CallVignetteDocking.morphFrame(vignette, 320f, CallBandGeometry.heightDp, 1f))
    }

    @Test
    fun `let go past the edge, it docks and then tells its host`() {
        val band = band()

        band.dockThen(reduceMotion = true) { docked++ }

        assertThat(docked).isEqualTo(1)
    }

    @Test
    fun `let go short of the edge, it springs back to the vignette`() {
        val band = band()
        runBlocking { band.follow(0.6f) }

        band.springBack(reduceMotion = true)

        assertThat(band.progress).isEqualTo(0f)
        assertThat(docked).isEqualTo(0)
    }
}
