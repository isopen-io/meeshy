package me.meeshy.sdk.model.fullscreen

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class VideoScrubTest {
    @Test fun `la fraction visee devient une position bornee a la duree`() {
        assertThat(VideoScrub.positionMs(0.5, 60_000)).isEqualTo(30_000)
        assertThat(VideoScrub.positionMs(-0.2, 60_000)).isEqualTo(0)
        assertThat(VideoScrub.positionMs(1.4, 60_000)).isEqualTo(60_000)
    }

    @Test fun `sans duree connue le glissement ne vise rien`() {
        assertThat(VideoScrub.positionMs(0.5, 0)).isEqualTo(0)
        assertThat(VideoScrub.positionMs(Double.NaN, 60_000)).isEqualTo(0)
    }

    @Test fun `la position lue devient une fraction bornee`() {
        assertThat(VideoScrub.fraction(15_000, 60_000)).isEqualTo(0.25f)
        assertThat(VideoScrub.fraction(90_000, 60_000)).isEqualTo(1f)
        assertThat(VideoScrub.fraction(-5, 60_000)).isEqualTo(0f)
        assertThat(VideoScrub.fraction(15_000, 0)).isEqualTo(0f)
    }

    @Test fun `le double toucher lateral vise une position en millisecondes`() {
        val jump = MediaStageSeek.resolve(x = 10f, width = 300f, position = 25.0, duration = 60.0)
        assertThat(VideoScrub.jumpTargetMs(jump)).isEqualTo(15_000)
        assertThat(VideoScrub.jumpTargetMs(null)).isNull()
    }
}
