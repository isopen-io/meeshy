package me.meeshy.app.chat

import androidx.compose.animation.core.SpringSpec
import androidx.compose.animation.core.TweenSpec
import androidx.compose.ui.unit.IntSize
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.accessibility.MotionSpecs
import org.junit.Test

/**
 * La loi 9 sous « Réduire les animations » ou l'économie d'énergie (#24430) : la bande entre et sort par un simple fondu,
 * et la hauteur de la plaque suit ce fondu minuté — jamais un ressort (iOS applique l'animation réduite à la mise en page).
 */
class ComposerFieldBandMotionTest {

    private fun sizeSpec(still: Boolean) =
        requireNotNull(composerBandTransform(still).sizeTransform).createAnimationSpec(IntSize(0, 0), IntSize(0, BAND_HEIGHT))

    @Test
    fun `reduced, the plate's height follows the short timed fade, never a spring`() {
        val spec = sizeSpec(still = true)
        assertThat(spec).isInstanceOf(TweenSpec::class.java)
        assertThat((spec as TweenSpec).durationMillis).isEqualTo(MotionSpecs.REDUCED_FADE_MILLIS)
    }

    @Test
    fun `in full motion, the plate's height rides the Meeshy rise`() {
        assertThat(sizeSpec(still = false)).isInstanceOf(SpringSpec::class.java)
    }

    private companion object {
        const val BAND_HEIGHT = 120
    }
}
