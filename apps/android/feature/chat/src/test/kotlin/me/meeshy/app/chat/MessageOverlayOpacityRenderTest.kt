package me.meeshy.app.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.component.chrome.LocalReduceTransparency
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.math.abs

/**
 * #21925 — rendu réel : sur un fil ROUGE, ni le voile ni le menu ne laissent passer le rouge quand la matière est
 * opaque (repli d'iOS sous l'API 31 et en transparence réduite). La capture S8 montrait l'en-tête et le lecteur audio
 * lisibles au travers.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h846dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MessageOverlayOpacityRenderTest {

    @get:Rule val compose = createComposeRule()

    private fun show() {
        compose.setContent {
            CompositionLocalProvider(LocalReduceTransparency provides true) {
                MeeshyTheme {
                    Box(Modifier.fillMaxSize().background(Color.Red)) {
                        MessageOverlaySurface(
                            sourceFrame = Rect(48f, 1200f, 648f, 1380f),
                            isOutgoing = false,
                            accentColor = Color(0xFF6366F1),
                            onDismiss = {},
                            onDragOutcome = {},
                            emojiBar = { Box(Modifier.size(200.dp, 52.dp)) },
                            hero = { Box(Modifier.size(200.dp, 60.dp)) },
                            menu = { Box(Modifier.fillMaxWidth().height(132.dp)) { Text("Répondre") } },
                        )
                    }
                }
            }
        }
        compose.mainClock.advanceTimeBy(2_000)
        compose.waitForIdle()
    }

    private fun assertNoRedAt(xPx: Int, yPx: Int) {
        val pixels = compose.onRoot().captureToImage().toPixelMap()
        val c = pixels[xPx, yPx]
        assertThat(abs(c.red - c.green)).isLessThan(0.04f)
    }

    @Test
    fun `le voile ne laisse pas lire le fil sous lui`() {
        show()
        val root = compose.onRoot().captureToImage()
        assertNoRedAt(root.width / 2, root.height / 20)
    }

    @Test
    fun `le menu ne laisse pas lire le fil sous lui`() {
        show()
        val bounds = compose.onNodeWithTag(MessageOverlayTags.MENU).getBoundsInRoot()
        val density = compose.density.density
        val x = ((bounds.left.value + bounds.right.value) / 2f * density).toInt()
        val y = ((bounds.top.value + bounds.bottom.value) / 2f * density).toInt()
        assertNoRedAt(x, y)
    }
}
