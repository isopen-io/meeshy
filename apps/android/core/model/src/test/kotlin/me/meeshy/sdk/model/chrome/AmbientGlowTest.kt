package me.meeshy.sdk.model.chrome

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class AmbientGlowTest {

    @Test
    fun `sous l'API 31 un halo se peint en degrade radial, jamais en disque a flouter`() {
        assertThat(resolveAmbientGlowRendering(sdkInt = 26)).isEqualTo(AmbientGlowRendering.RadialFade)
        assertThat(resolveAmbientGlowRendering(sdkInt = 28)).isEqualTo(AmbientGlowRendering.RadialFade)
        assertThat(resolveAmbientGlowRendering(sdkInt = 30)).isEqualTo(AmbientGlowRendering.RadialFade)
    }

    @Test
    fun `des l'API 31 le halo garde le flou, comme iOS`() {
        assertThat(resolveAmbientGlowRendering(sdkInt = 31)).isEqualTo(AmbientGlowRendering.Blurred)
        assertThat(resolveAmbientGlowRendering(sdkInt = 35)).isEqualTo(AmbientGlowRendering.Blurred)
    }

    @Test
    fun `le degrade est plein au centre et transparent au bord`() {
        val stops = AmbientGlowProfile.stops(discRadius = 150f, blurRadius = 80f)

        assertThat(stops.first().fraction).isEqualTo(0f)
        assertThat(stops.first().alpha).isAtLeast(0.95f)
        assertThat(stops.last().fraction).isEqualTo(1f)
        assertThat(stops.last().alpha).isEqualTo(0f)
    }

    @Test
    fun `le degrade s'eteint sans jamais remonter`() {
        val alphas = AmbientGlowProfile.stops(discRadius = 175f, blurRadius = 87.5f).map { it.alpha }

        alphas.zipWithNext().forEach { (inner, outer) -> assertThat(outer).isAtMost(inner) }
    }

    @Test
    fun `aucun bord net - deux paliers voisins ne sautent jamais de plus d'un tiers d'opacite`() {
        listOf(100f to 50f, 150f to 80f, 125f to 70f, 175f to 87.5f).forEach { (radius, blur) ->
            val alphas = AmbientGlowProfile.stops(discRadius = radius, blurRadius = blur).map { it.alpha }

            alphas.zipWithNext().forEach { (inner, outer) -> assertThat(inner - outer).isLessThan(0.34f) }
        }
    }

    @Test
    fun `le bord du disque d'origine est a mi-opacite, comme un disque flou`() {
        assertThat(AmbientGlowProfile.alphaAt(distance = 150f, discRadius = 150f, blurRadius = 80f))
            .isWithin(0.01f).of(0.5f)
    }

    @Test
    fun `le halo deborde du disque d'origine comme un flou non borne`() {
        val outer = AmbientGlowProfile.outerRadius(discRadius = 150f, blurRadius = 80f)

        assertThat(outer).isGreaterThan(150f + 80f)
    }
}
