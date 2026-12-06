package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ComposerRecordingWaveLawTest {

    @Test
    fun `la plaque garde la hauteur d'iOS et des barres de trois sur trois`() {
        assertThat(ComposerRecordingWaveLaw.PLATE_HEIGHT_DP).isEqualTo(72f)
        assertThat(ComposerRecordingWaveLaw.BAR_WIDTH_DP).isEqualTo(3f)
        assertThat(ComposerRecordingWaveLaw.BAR_SPACING_DP).isEqualTo(3f)
    }

    @Test
    fun `autant de barres que la largeur en tient, jamais moins d'une`() {
        assertThat(ComposerRecordingWaveLaw.barCount(widthDp = 297f)).isEqualTo(50)
        assertThat(ComposerRecordingWaveLaw.barCount(widthDp = 0f)).isEqualTo(1)
    }

    @Test
    fun `les echantillons s'interpolent sur les barres, le plus ancien a gauche`() {
        val levels = listOf(0f, 1f)

        assertThat(ComposerRecordingWaveLaw.level(index = 0, barCount = 3, levels = levels)).isEqualTo(0f)
        assertThat(ComposerRecordingWaveLaw.level(index = 1, barCount = 3, levels = levels)).isWithin(1e-6f).of(0.5f)
        assertThat(ComposerRecordingWaveLaw.level(index = 2, barCount = 3, levels = levels)).isEqualTo(1f)
    }

    @Test
    fun `sans echantillon la barre est au plancher, un niveau hors bornes y est ramene`() {
        assertThat(ComposerRecordingWaveLaw.level(index = 4, barCount = 10, levels = emptyList())).isEqualTo(0f)
        assertThat(ComposerRecordingWaveLaw.level(index = 0, barCount = 10, levels = listOf(1.4f))).isEqualTo(1f)
    }

    @Test
    fun `une barre va du plancher de quatre a la hauteur de la plaque`() {
        assertThat(ComposerRecordingWaveLaw.barHeight(level = 0f, maxHeightDp = 72f)).isEqualTo(4f)
        assertThat(ComposerRecordingWaveLaw.barHeight(level = 1f, maxHeightDp = 72f)).isEqualTo(72f)
        assertThat(ComposerRecordingWaveLaw.barHeight(level = 0.5f, maxHeightDp = 72f)).isEqualTo(38f)
        assertThat(ComposerRecordingWaveLaw.barHeight(level = 2f, maxHeightDp = 72f)).isEqualTo(72f)
    }
}
