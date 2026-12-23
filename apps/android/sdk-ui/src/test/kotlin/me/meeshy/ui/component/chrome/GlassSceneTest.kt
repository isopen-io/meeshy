package me.meeshy.ui.component.chrome

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.theme.MeeshyAdaptiveColors
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Le verre qui laisse deviner le fil (#26168) : la scène n'est suivie que sous un verre, et le texte y reste lisible. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class GlassSceneTest {

    @get:Rule
    val compose = createComposeRule()

    private var scene: GlassScene? = null
    private var glass by mutableStateOf(false)

    @Composable
    private fun Screen() {
        MeeshyTheme(darkTheme = false) {
            MeeshyBackground {
                val thread = rememberGlassScene(motion = { 0f }).also { scene = it }
                Box(Modifier.fillMaxSize().glassScene(thread))
                if (glass) MeeshyGlassSurface(Modifier.size(80.dp), scene = thread) {}
            }
        }
    }

    @Test
    fun `la scene n'est enregistree que pendant qu'un verre la regarde`() {
        compose.setContent { Screen() }
        compose.waitForIdle()
        assertThat(scene!!.isWatched).isFalse()

        glass = true
        compose.waitForIdle()
        assertThat(scene!!.isWatched).isTrue()

        glass = false
        compose.waitForIdle()
        assertThat(scene!!.isWatched).isFalse()
    }

    @Test
    @Config(sdk = [30])
    fun `la ou le verre est opaque, aucune scene`() {
        compose.setContent { Screen() }
        compose.waitForIdle()
        assertThat(scene).isNull()
    }

    @Test
    fun `sur une bulle pleine, le texte principal garde 4,5 pour 1, plus translucide que le verre ordinaire`() {
        listOf(false, true).forEach { dark ->
            val top = if (dark) GlassSurfaceValues.SCENE_TOP_ALPHA_DARK else GlassSurfaceValues.SCENE_TOP_ALPHA_LIGHT
            val bottom = if (dark) GlassSurfaceValues.SCENE_BOTTOM_ALPHA_DARK else GlassSurfaceValues.SCENE_BOTTOM_ALPHA_LIGHT
            listOf(top, bottom).forEach { alpha ->
                val plane = MeeshyAdaptiveColors.backgroundSecondary(dark).copy(alpha = alpha)
                listOf(MeeshyPalette.Indigo600, MeeshyPalette.Indigo500, Color.Gray).forEach { bubble ->
                    val behind = plane.compositeOver(bubble)
                    assertThat(contrast(MeeshyAdaptiveColors.textPrimary(dark), behind)).isAtLeast(4.5f)
                }
            }
            assertThat(top).isLessThan(bottom)
            assertThat(bottom).isLessThan(if (dark) GlassSurfaceValues.FILL_ALPHA_DARK else GlassSurfaceValues.FILL_ALPHA_LIGHT)
        }
    }

    private fun contrast(a: Color, b: Color): Float {
        val (low, high) = listOf(a.luminance(), b.luminance()).sorted()
        return (high + 0.05f) / (low + 0.05f)
    }
}
