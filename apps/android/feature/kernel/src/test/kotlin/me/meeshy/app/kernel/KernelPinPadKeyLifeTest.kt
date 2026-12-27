package me.meeshy.app.kernel

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performTouchInput
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #23090 — une touche du pavé vit à chaque frappe, même quand le doigt n'a fait que passer. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w360dp-h740dp")
class KernelPinPadKeyLifeTest {

    @get:Rule val compose = createComposeRule()

    private fun show(reduceMotion: Boolean) {
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides reduceMotion) {
                MeeshyTheme { KernelPinPad(title = "Code", onSubmit = { _, _ -> }) }
            }
        }
    }

    private fun keyWidth() = compose.onNodeWithContentDescription("5").fetchSemanticsNode().boundsInRoot.width

    /** Les largeurs de la touche image par image après un toucher de 10 ms. */
    private fun widthsAfterABriefTap(): List<Float> {
        compose.mainClock.autoAdvance = false
        compose.onNodeWithContentDescription("5").performTouchInput {
            down(center)
            advanceEventTime(10)
            up()
        }
        return List(FRAMES) {
            compose.mainClock.advanceTimeByFrame()
            keyWidth()
        }
    }

    @Test
    fun `a brief tap sinks the key, which overshoots before it settles`() {
        show(reduceMotion = false)
        val rest = keyWidth()

        val widths = widthsAfterABriefTap()

        assertThat(widths.min()).isLessThan(rest * 0.92f)
        assertThat(widths.max()).isGreaterThan(rest * 1.005f)
        assertThat(widths.last()).isWithin(rest * 0.01f).of(rest)
    }

    @Test
    fun `with animations removed, the key does not move`() {
        show(reduceMotion = true)
        val rest = keyWidth()

        assertThat(widthsAfterABriefTap().toSet()).containsExactly(rest)
    }

    @Test
    fun `a reserved second line keeps its room and says nothing to TalkBack`() {
        var subtitle by mutableStateOf("\u00A0")
        compose.setContent { MeeshyTheme { KernelPinPad(title = "Code", onSubmit = { _, _ -> }, subtitle = subtitle) } }
        fun keyTop() = compose.onNodeWithContentDescription("5").fetchSemanticsNode().boundsInRoot.top
        val reserved = keyTop()
        compose.onNodeWithText("\u00A0").assertDoesNotExist()

        subtitle = "3 tries left"
        compose.waitForIdle()

        compose.onNodeWithText("3 tries left").assertExists()
        assertThat(keyTop()).isWithin(0.5f).of(reserved)
    }

    @Test
    fun `a refusal leaves the keys under the finger`() {
        var warning by mutableStateOf<String?>(null)
        compose.setContent { MeeshyTheme { KernelPinPad(title = "Code", onSubmit = { _, _ -> }, warning = warning) } }
        fun keyTop() = compose.onNodeWithContentDescription("5").fetchSemanticsNode().boundsInRoot.top
        val before = keyTop()

        warning = "Code incorrect."
        compose.waitForIdle()

        compose.onNodeWithText("Code incorrect.").assertExists()
        assertThat(keyTop()).isEqualTo(before)
    }

    private companion object {
        const val FRAMES = 60
    }
}
