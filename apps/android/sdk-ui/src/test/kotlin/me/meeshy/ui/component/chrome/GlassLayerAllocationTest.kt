package me.meeshy.ui.component.chrome

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.GraphicsContext
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.platform.LocalGraphicsContext
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Sous l'API 31 le verre est opaque : rien ne floute, donc ni le fond ni une surface de verre n'a de
 * calque à enregistrer. Un `GraphicsLayer` créé quand même passe, sous l'API 23 à 28, par la persistance
 * `ImageReader` de Compose 1.7 (que Compose s'interdit lui-même pour ses calques sous l'API 28) : sur le S8
 * (Android 9), le fil cessait alors de dessiner ce qui s'y ajoutait (#21988, #21967).
 */
@RunWith(RobolectricTestRunner::class)
class GlassLayerAllocationTest {

    @get:Rule
    val compose = createComposeRule()

    private class CountingGraphicsContext(private val delegate: GraphicsContext) : GraphicsContext {
        var created = 0
            private set

        override fun createGraphicsLayer(): GraphicsLayer {
            created++
            return delegate.createGraphicsLayer()
        }

        override fun releaseGraphicsLayer(layer: GraphicsLayer) = delegate.releaseGraphicsLayer(layer)
    }

    private fun layersCreatedBy(content: @Composable () -> Unit): Int {
        lateinit var counting: CountingGraphicsContext
        compose.setContent {
            counting = CountingGraphicsContext(LocalGraphicsContext.current)
            CompositionLocalProvider(LocalGraphicsContext provides counting) {
                MeeshyTheme(darkTheme = false) { content() }
            }
        }
        compose.waitForIdle()
        return counting.created
    }

    @Test
    @Config(sdk = [28])
    fun onAndroid9TheBackgroundAndAGlassSurfaceAllocateNoGraphicsLayer() {
        val created = layersCreatedBy {
            MeeshyBackground {
                MeeshyGlassSurface(Modifier.size(80.dp)) { Box(Modifier.size(40.dp)) }
            }
        }

        assertThat(created).isEqualTo(0)
    }

    @Test
    @Config(sdk = [28])
    fun onAndroid9TheBackgroundProvidesNoBackdropToBlur() {
        var composed = false
        var backdrop: GlassBackdrop? = null
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                MeeshyBackground {
                    composed = true
                    backdrop = LocalGlassBackdrop.current
                }
            }
        }
        compose.waitForIdle()

        assertThat(composed).isTrue()
        assertThat(backdrop).isNull()
    }

    @Test
    @Config(sdk = [31])
    fun fromAndroid12TheBackgroundStillRecordsTheBackdropTheGlassBlurs() {
        var backdrop: GlassBackdrop? = null
        val created = layersCreatedBy {
            MeeshyBackground { backdrop = LocalGlassBackdrop.current }
        }

        assertThat(backdrop).isNotNull()
        assertThat(created).isAtLeast(1)
    }
}
