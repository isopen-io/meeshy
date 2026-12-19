package me.meeshy.ui.component.kit

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.graphics.toArgb
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * K23 rendu : le halo pose l'état « sélectionné » et le retire, une boîte arrondie non choisie ne peint rien et choisie
 * peint hors de l'objet ; les repères ne peignent que la ligne engagée, rien au repos, ne captent aucun toucher et ne se
 * reflètent pas en RTL. Miroir de `MeeshySelectionFeedbackTests` (iOS).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MeeshySelectionFeedbackBehaviorTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun render(
        direction: LayoutDirection = LayoutDirection.Ltr,
        reduceMotion: Boolean = false,
        content: @Composable () -> Unit,
    ) {
        compose.setContent {
            MeeshyTheme(darkTheme = true) {
                CompositionLocalProvider(LocalLayoutDirection provides direction, LocalReduceMotion provides reduceMotion) {
                    Box(Modifier.size(SCENE_DP.dp).background(MeeshyMediaChromeColors.MediaBackdrop), contentAlignment = Alignment.Center) {
                        content()
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun shot(): Bitmap {
        val root = compose.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0)
        val bitmap = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
        compose.runOnUiThread { root.draw(Canvas(bitmap)) }
        return bitmap
    }

    private fun selectedState(expected: Boolean) = SemanticsMatcher.expectValue(SemanticsProperties.Selected, expected)

    private fun hasNoSelectedState() = SemanticsMatcher("sans état sélectionné") { SemanticsProperties.Selected !in it.config }

    @Composable
    private fun Haloed(selected: Boolean) {
        Box(
            Modifier
                .size(OBJECT_DP.dp)
                .testTag("objet")
                .meeshySelectionHalo(selected, shape = MeeshySelectionHaloShape.Rounded(8.dp))
                .background(MeeshyPalette.Indigo500),
        )
    }

    @Test
    fun `le halo pose l'etat selectionne`() {
        render { Haloed(selected = true) }
        compose.onNodeWithTag("objet").assert(selectedState(true))
    }

    @Test
    fun `le halo n'agrandit pas la cible`() {
        render { Haloed(selected = true) }
        compose.onNodeWithTag("objet").assertWidthIsEqualTo(OBJECT_DP.dp).assertHeightIsEqualTo(OBJECT_DP.dp)
    }

    @Test
    fun `une silhouette retombee sur la boite ne remplit jamais l'objet, seule sa lueur deborde`() {
        render { Box(Modifier.size(OBJECT_DP.dp).meeshySelectionHalo(true)) }
        val image = shot()
        assertThat(isInk(image.getPixel(SCENE_DP / 2, SCENE_DP / 2))).isFalse()
        assertThat(isInk(image.getPixel(OUTSIDE_PX, SCENE_DP / 2))).isTrue()
    }

    @Test
    fun `non choisi, aucun etat selectionne et rien hors de l'objet`() {
        render { Haloed(selected = false) }
        compose.onNodeWithTag("objet").assert(hasNoSelectedState())
        assertThat(isInk(shot().getPixel(OUTSIDE_PX, SCENE_DP / 2))).isFalse()
    }

    @Test
    fun `choisi, la boite arrondie peint hors de l'objet`() {
        render { Haloed(selected = true) }
        assertThat(isInk(shot().getPixel(OUTSIDE_PX, SCENE_DP / 2))).isTrue()
    }

    @Test
    fun `le halo se retire avec l'etat selectionne`() {
        var selected by mutableStateOf(true)
        render(reduceMotion = true) { Haloed(selected) }
        compose.onNodeWithTag("objet").assert(selectedState(true))
        compose.runOnUiThread { selected = false }
        compose.waitForIdle()
        compose.onNodeWithTag("objet").assert(hasNoSelectedState())
        assertThat(isInk(shot().getPixel(OUTSIDE_PX, SCENE_DP / 2))).isFalse()
    }

    @Test
    fun `les reperes ne peignent que la ligne engagee, en jaune, d'un bord a l'autre`() {
        render { MeeshySnapGuides(active = true, engaged = MeeshySnapLines(vertical = listOf(0.5f)), haptic = MeeshySnapHaptic.None) }
        val image = shot()
        assertThat(hasYellow(image, SCENE_DP / 2, 2)).isTrue()
        assertThat(hasYellow(image, SCENE_DP / 2, SCENE_DP - 3)).isTrue()
        assertThat(image.getPixel(SCENE_DP / 4, SCENE_DP / 2)).isEqualTo(MeeshyMediaChromeColors.MediaBackdrop.toArgb())
    }

    @Test
    fun `au repos rien ne se peint`() {
        render { MeeshySnapGuides(active = false, engaged = MeeshySnapLines(vertical = listOf(0.5f)), haptic = MeeshySnapHaptic.None) }
        assertThat(shot().getPixel(SCENE_DP / 2, SCENE_DP / 2)).isEqualTo(MeeshyMediaChromeColors.MediaBackdrop.toArgb())
    }

    @Test
    fun `ni contour ni candidates si l'hote ne les passe pas`() {
        render { MeeshySnapGuides(active = true, engaged = MeeshySnapLines(vertical = listOf(0.5f)), haptic = MeeshySnapHaptic.None) }
        val image = shot()
        assertThat(image.getPixel(1, SCENE_DP / 2)).isEqualTo(MeeshyMediaChromeColors.MediaBackdrop.toArgb())
        assertThat(image.getPixel((SCENE_DP * 0.18f).toInt(), SCENE_DP / 2)).isEqualTo(MeeshyMediaChromeColors.MediaBackdrop.toArgb())
    }

    @Test
    fun `le contour se trace quand l'hote le demande`() {
        render { MeeshySnapGuides(active = true, showsBounds = true, haptic = MeeshySnapHaptic.None) }
        assertThat(shot().getPixel(1, SCENE_DP / 2)).isNotEqualTo(MeeshyMediaChromeColors.MediaBackdrop.toArgb())
    }

    @Test
    fun `les reperes ne captent aucun toucher`() {
        var taps = 0
        render {
            Box(Modifier.size(SCENE_DP.dp).testTag("dessous").clickable { taps += 1 })
            MeeshySnapGuides(active = true, engaged = MeeshySnapLines(vertical = listOf(0.5f)), showsBounds = true, haptic = MeeshySnapHaptic.None)
        }
        compose.onNodeWithTag("dessous").performClick()
        assertThat(taps).isEqualTo(1)
    }

    @Test
    fun `pas de miroir en RTL, une fraction se compte depuis la gauche physique`() {
        render(direction = LayoutDirection.Rtl) {
            MeeshySnapGuides(active = true, engaged = MeeshySnapLines(vertical = listOf(0.25f)), haptic = MeeshySnapHaptic.None)
        }
        val image = shot()
        assertThat(hasYellow(image, SCENE_DP / 4, SCENE_DP / 2)).isTrue()
        assertThat(hasYellow(image, SCENE_DP * 3 / 4, SCENE_DP / 2)).isFalse()
    }

    private fun hasYellow(image: Bitmap, x: Int, y: Int): Boolean = (x - 1..x + 1).any { column ->
        val pixel = image.getPixel(column, y)
        val red = pixel shr RED_SHIFT and CHANNEL_MASK
        val blue = pixel and CHANNEL_MASK
        red > YELLOW_RED_FLOOR && red > blue * 2
    }

    private fun isInk(pixel: Int): Boolean = (pixel shr RED_SHIFT and CHANNEL_MASK) > INK_THRESHOLD

    private companion object {
        const val SCENE_DP = 200
        const val OBJECT_DP = 60
        const val OUTSIDE_PX = (SCENE_DP - OBJECT_DP) / 2 - 4
        const val RED_SHIFT = 16
        const val CHANNEL_MASK = 0xFF
        const val INK_THRESHOLD = 20
        const val YELLOW_RED_FLOOR = 120
    }
}
