package me.meeshy.app.kernel

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.text.TextLayoutResult
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshyKitColor
import me.meeshy.ui.theme.DarkMeeshyTokens
import me.meeshy.ui.theme.LightMeeshyTokens
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.MeeshyThemeTokens
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #26100 — le lien qui change de clavier se lit sur chaque plan où le pavé se pose (WCAG AA, texte courant : 4,5 pour 1). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelPinPadContrastTest {

    @get:Rule val compose = createComposeRule()

    @Test
    fun `the link to letters reads on every dark plane`() = everyPlane(DarkMeeshyTokens, KernelCodeKind.DIGITS, TO_LETTERS)

    @Test
    fun `the link to letters reads on every light plane`() = everyPlane(LightMeeshyTokens, KernelCodeKind.DIGITS, TO_LETTERS)

    @Test
    fun `the link back to the keys reads on every dark plane`() = everyPlane(DarkMeeshyTokens, KernelCodeKind.ALPHANUMERIC, TO_DIGITS)

    private fun everyPlane(tokens: MeeshyThemeTokens, kind: KernelCodeKind, link: String) {
        val ink = paintedInk(isDark = tokens == DarkMeeshyTokens, kind = kind, link = link)
        val planes = mapOf(
            "backgroundPrimary" to tokens.backgroundPrimary,
            "backgroundSecondary" to tokens.backgroundSecondary,
            "backgroundTertiary" to tokens.backgroundTertiary,
        )
        assertWithMessage("an opaque ink, so its contrast is the one painted").that(ink.alpha).isEqualTo(1f)
        planes.forEach { (name, plane) ->
            assertWithMessage("« $link » on $name").that(MeeshyKitColor.contrast(ink, plane)).isAtLeast(AA_NORMAL_TEXT)
        }
    }

    /** La couleur que le texte reçoit à l'écran, telle que la mise en page la peint. */
    private fun paintedInk(isDark: Boolean, kind: KernelCodeKind, link: String): Color {
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme(darkTheme = isDark) { KernelPinPad(title = "Code", onSubmit = { _, _ -> }, kind = kind) }
            }
        }
        val layouts = mutableListOf<TextLayoutResult>()
        val node = compose.onNodeWithText(link, useUnmergedTree = true).fetchSemanticsNode()
        node.config[SemanticsActions.GetTextLayoutResult].action?.invoke(layouts)
        return layouts.single().layoutInput.style.color
    }

    private companion object {
        const val AA_NORMAL_TEXT = 4.5
        const val TO_LETTERS = "Alphanumeric code"
        const val TO_DIGITS = "Digit code"
    }
}
