package me.meeshy.ui.component.viewer

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class PagerSwipeCommitTest {

    private val width = 400f

    private fun target(current: Int = 2, count: Int = 5, translation: Float, velocity: Float = 0f) =
        PagerSwipeCommit.targetIndex(
            current = current, count = count, translation = translation, velocity = velocity,
            pageWidth = width, flickVelocity = PagerSwipeCommit.FLICK_VELOCITY_DP,
        )

    @Test
    fun `un relache lent avant soixante pour cent revient sur la page`() {
        assertThat(target(translation = -0.55f * width)).isEqualTo(2)
        assertThat(target(translation = 0.55f * width)).isEqualTo(2)
    }

    @Test
    fun `un relache lent a soixante pour cent passe dans le sens du doigt`() {
        assertThat(target(translation = -0.6f * width)).isEqualTo(3)
        assertThat(target(translation = 0.6f * width)).isEqualTo(1)
    }

    @Test
    fun `un balayage franc passe meme court s'il va dans le sens du doigt`() {
        assertThat(target(translation = -0.1f * width, velocity = -650f)).isEqualTo(3)
        assertThat(target(translation = 0.1f * width, velocity = 650f)).isEqualTo(1)
    }

    @Test
    fun `un balayage sous le seuil de vitesse ne passe pas`() {
        assertThat(target(translation = -0.3f * width, velocity = -649f)).isEqualTo(2)
    }

    @Test
    fun `une vitesse contraire annule meme loin`() {
        assertThat(target(translation = -0.9f * width, velocity = 700f)).isEqualTo(2)
        assertThat(target(translation = 0.9f * width, velocity = -700f)).isEqualTo(2)
    }

    @Test
    fun `un geste ne franchit jamais plus d'une page`() {
        assertThat(target(translation = -2.5f * width, velocity = -3000f)).isEqualTo(3)
    }

    @Test
    fun `aux bords la page reste en place`() {
        assertThat(target(current = 0, translation = 0.9f * width)).isEqualTo(0)
        assertThat(target(current = 4, translation = -0.9f * width)).isEqualTo(4)
    }

    @Test
    fun `sans largeur ni page rien ne bouge`() {
        assertThat(PagerSwipeCommit.targetIndex(current = 1, count = 3, translation = -300f, velocity = 0f, pageWidth = 0f, flickVelocity = 650f)).isEqualTo(1)
        assertThat(PagerSwipeCommit.targetIndex(current = 0, count = 0, translation = -300f, velocity = 0f, pageWidth = 400f, flickVelocity = 650f)).isEqualTo(0)
        assertThat(target(translation = 0f, velocity = -2000f)).isEqualTo(2)
    }

    @Test
    fun `les constantes sont celles d'iOS`() {
        assertThat(PagerSwipeCommit.DISTANCE_FRACTION).isEqualTo(0.6f)
        assertThat(PagerSwipeCommit.FLICK_VELOCITY_DP).isEqualTo(650f)
    }
}
