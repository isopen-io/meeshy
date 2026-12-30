package me.meeshy.ui.component.avatar

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.circles.tint
import me.meeshy.ui.component.kit.MeeshyKitColor
import me.meeshy.ui.component.kit.inkOnFull
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** #20532 — la goutte du Sang est rouge sang, la flamme du Proche va du jaune au rouge ; l'indigo n'y revient pas. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CircleLevelColorsTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val painted = listOf(RelationLevel.BLOOD, RelationLevel.CLOSE)

    private fun style(level: RelationLevel): CircleBadgeStyle = checkNotNull(circleBadgeStyle(level))

    /** Les pixels opaques du glyphe seul, dessiné en grand sur un fond transparent, de haut en bas. */
    private fun glyphRows(level: RelationLevel, reduceMotion: Boolean = true): List<Color> {
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalReduceMotion provides reduceMotion) {
                    Box(Modifier.size(96.dp).background(Color.Blue)) { CircleLevelGlyph(level, size = 96.dp) }
                }
            }
        }
        compose.waitForIdle()
        val root = compose.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0)
        val bitmap = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
        compose.runOnUiThread { root.draw(Canvas(bitmap)) }
        val side = with(compose.density) { 96.dp.roundToPx() }
        return (0 until side).flatMap { y -> (0 until side).map { x -> Color(bitmap.getPixel(x, y)) } }
            .filter { it.blue < 0.4f }
    }

    @Test
    fun `le Sang est d'une seule couleur, rouge sang`() {
        assertThat(style(RelationLevel.BLOOD).colors).containsExactly(MeeshyPalette.ErrorStrong)
    }

    @Test
    fun `le Proche va du jaune a l'orange puis au rouge, et lui seul vacille`() {
        assertThat(style(RelationLevel.CLOSE).colors)
            .containsExactly(MeeshyPalette.Warning, MeeshyPalette.Orange500, MeeshyPalette.ErrorStrong).inOrder()
        assertThat(style(RelationLevel.CLOSE).flickers).isTrue()
        assertThat(style(RelationLevel.BLOOD).flickers).isFalse()
    }

    @Test
    fun `ni l'indigo ni le blanc ne reviennent sur Sang et Proche`() {
        val brand = setOf(
            MeeshyPalette.Indigo300, MeeshyPalette.Indigo400, MeeshyPalette.Indigo500, MeeshyPalette.Indigo600, Color.White,
        )
        painted.forEach { level ->
            assertWithMessage(level.name).that((style(level).colors + style(level).plate + style(level).tint).toSet().intersect(brand)).isEmpty()
        }
    }

    @Test
    fun `chaque couleur du glyphe se detache du disque a 3 pour 1 au moins`() {
        painted.forEach { level ->
            style(level).colors.forEach { color ->
                assertWithMessage("${level.name} $color").that(MeeshyKitColor.contrast(color, style(level).plate)).isAtLeast(3.0)
            }
        }
    }

    @Test
    fun `la couleur d'un niveau partout ailleurs est celle de son glyphe`() {
        painted.forEach { level ->
            assertThat(level.tint()).isEqualTo(style(level).tint)
            assertThat(style(level).colors).contains(level.tint())
        }
    }

    @Test
    fun `l'encre posee sur la pilule pleine d'un niveau tient 4,5 pour 1`() {
        painted.forEach { level ->
            assertWithMessage(level.name).that(MeeshyKitColor.contrast(inkOnFull(level.tint()), level.tint())).isAtLeast(4.5)
        }
    }

    @Test
    fun `les autres niveaux n'ont pas de couleur a eux et gardent le blanc sur la marque`() {
        (RelationLevel.entries - painted.toSet()).forEach { assertThat(circleBadgeStyle(it)).isNull() }
    }

    @Test
    fun `a l'ecran, la goutte est peinte en rouge sang`() {
        val pixels = glyphRows(RelationLevel.BLOOD)
        assertThat(pixels).isNotEmpty()
        val middle = pixels[pixels.size / 2]
        assertThat(MeeshyKitColor.contrast(middle, MeeshyPalette.ErrorStrong)).isLessThan(1.05)
    }

    @Test
    fun `a l'ecran, la flamme est jaune en haut et rouge en bas`() {
        val pixels = glyphRows(RelationLevel.CLOSE)
        assertThat(pixels).isNotEmpty()
        val top = pixels.take(20).map { it.green }.average()
        val bottom = pixels.takeLast(20).map { it.green }.average()
        assertThat(top).isGreaterThan(bottom + 0.2)
    }
}
