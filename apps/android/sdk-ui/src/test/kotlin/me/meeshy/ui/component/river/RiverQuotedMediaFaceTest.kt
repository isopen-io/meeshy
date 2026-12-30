package me.meeshy.ui.component.river

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** #26824 — l'affiche d'une vidéo citée porte sa marque de lecture, celle d'une photo n'en a pas. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RiverQuotedMediaFaceTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    /** Le pixel du milieu de la face, l'image servie n'étant pas chargée : la teinte de la voix, ou la marque posée dessus. */
    private fun centre(isVideo: Boolean): Color {
        compose.setContent {
            MeeshyTheme { RiverQuotedMediaFace("https://cdn.example/poster.jpg", tint = Color.Blue, onClick = {}, isVideo = isVideo) }
        }
        compose.waitForIdle()
        val root = compose.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0)
        val bitmap = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
        compose.runOnUiThread { root.draw(Canvas(bitmap)) }
        val middle = with(compose.density) { 18.dp.roundToPx() }
        return Color(bitmap.getPixel(middle, middle))
    }

    @Test
    fun `une video porte la marque de lecture en blanc au centre`() {
        val pixel = centre(isVideo = true)

        assertThat(pixel.red).isGreaterThan(0.9f)
        assertThat(pixel.green).isGreaterThan(0.9f)
    }

    @Test
    fun `une photo n'en porte pas`() {
        assertThat(centre(isVideo = false).red).isLessThan(0.5f)
    }

    @Test
    fun `la face d'une video s'ouvre au toucher comme celle d'une photo`() {
        var opened = 0
        compose.setContent {
            MeeshyTheme { RiverQuotedMediaFace("https://cdn.example/poster.jpg", tint = Color.Blue, onClick = { opened++ }, isVideo = true) }
        }

        compose.onNodeWithContentDescription("Open quoted media").assertHasClickAction().performClick()

        assertThat(opened).isEqualTo(1)
    }
}
