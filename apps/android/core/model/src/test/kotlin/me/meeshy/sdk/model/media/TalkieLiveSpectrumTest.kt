package me.meeshy.sdk.model.media

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Le spectre d'un message talkie suit en direct le niveau du son émis pendant la lecture (#21856). */
class TalkieLiveSpectrumTest {

    @Test
    fun `le silence pose toutes les barres au plancher`() {
        val heights = TalkieSpectrum.liveHeightsDp(level = 0f, timeSeconds = 1.0)
        assertThat(heights).hasSize(TalkieSpectrum.BAR_COUNT)
        heights.forEach { assertThat(it).isWithin(0.001f).of(TalkieSpectrum.MIN_BAR_DP) }
    }

    @Test
    fun `une voix forte leve le centre plus haut que les bords, en miroir`() {
        val heights = TalkieSpectrum.liveHeightsDp(level = 1f, timeSeconds = 0.4)
        val centre = heights[TalkieSpectrum.BAR_COUNT / 2]
        assertThat(centre).isGreaterThan(heights.first())
        assertThat(centre).isAtMost(TalkieSpectrum.MAX_BAR_DP)
        assertThat(heights.first()).isWithin(0.001f).of(heights.last())
    }

    @Test
    fun `le spectre bouge quand le niveau bouge`() {
        val low = TalkieSpectrum.liveHeightsDp(level = 0.2f, timeSeconds = 0.5)
        val high = TalkieSpectrum.liveHeightsDp(level = 0.9f, timeSeconds = 0.5)
        assertThat(high[TalkieSpectrum.BAR_COUNT / 2]).isGreaterThan(low[TalkieSpectrum.BAR_COUNT / 2])
    }
}
