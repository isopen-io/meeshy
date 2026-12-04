package me.meeshy.sdk.model.fullscreen

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class VideoStageLawTest {

    @Test
    fun `une vidéo plein écran arrivée au bout se met en pause au début et montre ses commandes`() {
        assertThat(VideoStageLaw.LOOPS).isFalse()
        assertThat(VideoStageLaw.ended()).isEqualTo(VideoStageRest(paused = true, controlsShown = true, positionMs = 0L, fraction = 0f))
    }

    @Test
    fun `le chrome s'efface pendant la fenêtre flottante et pendant le glissement de fermeture`() {
        assertThat(VideoStageLaw.chromeShown(controlsShown = true, inPip = false, dragging = false)).isTrue()
        assertThat(VideoStageLaw.chromeShown(controlsShown = false, inPip = false, dragging = false)).isFalse()
        assertThat(VideoStageLaw.chromeShown(controlsShown = true, inPip = true, dragging = false)).isFalse()
        assertThat(VideoStageLaw.chromeShown(controlsShown = true, inPip = false, dragging = true)).isFalse()
        assertThat(VideoStageLaw.isDragging(0f)).isFalse()
        assertThat(VideoStageLaw.isDragging(12f)).isTrue()
        assertThat(VideoStageLaw.dragFraction(60f, 120f)).isEqualTo(0.5f)
        assertThat(VideoStageLaw.dragFraction(600f, 120f)).isEqualTo(1f)
        assertThat(VideoStageLaw.dragFraction(60f, 0f)).isEqualTo(0f)
    }

    @Test
    fun `le bouton central s'estompe avec le fond pendant le glissement`() {
        assertThat(VideoStageLaw.centerAlpha(shown = 1f, dragOffset = 0f, dismissDistance = 120f)).isEqualTo(1f)
        assertThat(VideoStageLaw.centerAlpha(shown = 1f, dragOffset = 60f, dismissDistance = 120f)).isEqualTo(0.5f)
        assertThat(VideoStageLaw.centerAlpha(shown = 1f, dragOffset = 400f, dismissDistance = 120f)).isEqualTo(0f)
        assertThat(VideoStageLaw.centerAlpha(shown = 0.4f, dragOffset = 60f, dismissDistance = 120f)).isEqualTo(0.2f)
        assertThat(VideoStageLaw.centerAlpha(shown = 1f, dragOffset = 60f, dismissDistance = 0f)).isEqualTo(1f)
    }

    @Test
    fun `l'horloge ne change qu'à la seconde entière`() {
        assertThat(VideoStageLaw.clockMoved(shownMs = 1_000L, liveMs = 1_990L)).isFalse()
        assertThat(VideoStageLaw.clockMoved(shownMs = 1_990L, liveMs = 2_000L)).isTrue()
        assertThat(VideoStageLaw.clockMoved(shownMs = 5_000L, liveMs = 0L)).isTrue()
    }

    @Test
    fun `le pouce de la piste suit la partie jouée et grossit sous le doigt`() {
        assertThat(VideoScrubThumb.RADIUS_DP).isEqualTo(6f)
        assertThat(VideoScrubThumb.scale(pressed = false)).isEqualTo(1f)
        assertThat(VideoScrubThumb.scale(pressed = true)).isEqualTo(1.25f)
        assertThat(VideoScrubThumb.centerX(fraction = 0.25f, width = 200f, rtl = false)).isEqualTo(50f)
        assertThat(VideoScrubThumb.centerX(fraction = 0.25f, width = 200f, rtl = true)).isEqualTo(150f)
        assertThat(VideoScrubThumb.centerX(fraction = 4f, width = 200f, rtl = false)).isEqualTo(200f)
        assertThat(VideoScrubThumb.centerX(fraction = Float.NaN, width = 200f, rtl = false)).isEqualTo(0f)
    }

    @Test
    fun `une vidéo ne sort que claire, autorisée par son porteur et distante`() {
        assertThat(VideoStageLaw.mayExport(secure = false, carrierAllows = true, url = "https://gate.meeshy.me/v.mp4")).isTrue()
        assertThat(VideoStageLaw.mayExport(secure = true, carrierAllows = true, url = "https://gate.meeshy.me/v.mp4")).isFalse()
        assertThat(VideoStageLaw.mayExport(secure = false, carrierAllows = false, url = "https://gate.meeshy.me/v.mp4")).isFalse()
        assertThat(VideoStageLaw.mayExport(secure = false, carrierAllows = true, url = "file:///data/v.mp4")).isFalse()
        assertThat(VideoStageLaw.mayExport(secure = false, carrierAllows = true, url = "")).isFalse()
    }
}
