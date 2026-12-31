package me.meeshy.app.kernel

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.accessibility.AccessibilityAnnouncer
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** #23920 — le pavé suit la place, le texte et l'accent de sa surface, et dit à TalkBack qu'un chiffre est saisi. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w900dp-h1200dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KernelPinPadSurfaceTest {

    @get:Rule val compose = createComposeRule()

    private lateinit var root: View
    private val heard = mutableListOf<String>()
    private val sent = mutableListOf<String>()
    private val announcer = AccessibilityAnnouncer(isScreenReaderActive = { true }, sink = { text, _ -> heard += text })

    private fun show(surface: DpSize, fontScale: Float = 1f, host: @Composable (@Composable () -> Unit) -> Unit = { it() }) = compose.setContent {
        CompositionLocalProvider(LocalReduceMotion provides true, LocalDensity provides Density(1f, fontScale)) {
            root = LocalView.current
            MeeshyTheme {
                host {
                    Box(Modifier.size(surface)) {
                        KernelPinPad(title = "Code", onSubmit = { code, _ -> sent += code }, modifier = Modifier.fillMaxSize(), announcer = announcer)
                    }
                }
            }
        }
    }

    private fun key(label: String) = compose.onNode(hasContentDescription(label) and hasClickAction())

    private fun tap(label: String) {
        key(label).performScrollTo().performClick()
        compose.waitForIdle()
    }

    private fun keySide() = key("5").fetchSemanticsNode().size.width

    @Test
    fun `a digit is announced without being named, and deleting says nothing`() {
        show(FULL_SCREEN)

        tap("7")
        tap("Delete")

        assertThat(heard).containsExactly("Digit entered")
    }

    @Test
    fun `a digit counts as soon as the finger lands, and only once`() {
        show(FULL_SCREEN)

        key("7").performTouchInput { down(center) }
        compose.waitForIdle()
        assertThat(heard).containsExactly("Digit entered")

        key("7").performTouchInput { up() }
        compose.waitForIdle()
        assertThat(heard).containsExactly("Digit entered")
    }

    @Test
    fun `fingers that overlap lose no digit`() {
        show(FULL_SCREEN)
        val centres = CODE.associateWith { key(it.toString()).fetchSemanticsNode().boundsInRoot.center }

        compose.onRoot().performTouchInput {
            CODE.forEachIndexed { index, digit ->
                down(index, centres.getValue(digit))
                if (index > 0) up(index - 1)
            }
            up(CODE.lastIndex)
        }
        compose.waitUntil(5_000) { sent.isNotEmpty() }

        assertThat(sent).containsExactly(CODE)
    }

    @Test
    fun `the keys grow on a full screen`() {
        show(FULL_SCREEN)
        assertThat(keySide()).isEqualTo(88)
    }

    @Test
    fun `the keys shrink in a small sheet and stay touchable`() {
        show(SMALL_SHEET)
        assertThat(keySide()).isEqualTo(48)
    }

    @Test
    fun `larger text takes its room from the keys before the pad scrolls`() {
        show(PHONE, fontScale = 1.3f)
        assertThat(keySide()).isLessThan(72)
        assertThat(keySide()).isAtLeast(48)
    }

    @Test
    fun `the pad reads 1 2 3 from left to right in Arabic`() {
        show(FULL_SCREEN) { CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl, content = it) }

        assertThat(key("1").fetchSemanticsNode().boundsInRoot.left).isLessThan(key("3").fetchSemanticsNode().boundsInRoot.left)
    }

    @Test
    fun `the dots fill with the accent of the host`() {
        show(FULL_SCREEN) { CompositionLocalProvider(LocalKernelHostTint provides HOST, content = it) }
        assertThat(firstDotAfterADigit()).isEqualTo(HOST)
    }

    @Test
    fun `without a host accent, the dots fill with the brand`() {
        show(FULL_SCREEN)
        assertThat(firstDotAfterADigit()).isEqualTo(MeeshyPalette.Indigo500)
    }

    private fun firstDotAfterADigit(): Color {
        tap("5")
        val dots = compose.onNodeWithContentDescription("1 digit entered").fetchSemanticsNode().boundsInRoot
        val shot = compose.runOnIdle {
            Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888).also { root.draw(Canvas(it)) }
        }
        return Color(shot.getPixel(dots.left.toInt() + DOT_CENTRE, dots.center.y.toInt()))
    }

    private companion object {
        val FULL_SCREEN = DpSize(800.dp, 1_100.dp)
        val PHONE = DpSize(360.dp, 600.dp)
        val SMALL_SHEET = DpSize(360.dp, 320.dp)
        const val DOT_CENTRE = 7
        const val CODE = "284917"
        val HOST = Color(0xFF00875A)
    }
}
