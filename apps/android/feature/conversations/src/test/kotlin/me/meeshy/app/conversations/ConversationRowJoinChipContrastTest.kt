package me.meeshy.app.conversations

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.text.TextLayoutResult
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.conversations.R
import me.meeshy.ui.component.kit.MeeshyKitColor
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** #26823 — « Dedans » se lit sur son vert : 4,5 pour 1 au moins, en clair comme en sombre, sans toucher au vert. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ConversationRowJoinChipContrastTest {

    @get:Rule
    val compose = createComposeRule()

    /** L'encre du mot tel qu'il est posé à l'écran, jamais celle que la règle annonce. */
    private fun drawnInk(dark: Boolean): Color {
        compose.setContent { MeeshyTheme(darkTheme = dark) { ConversationRowJoinButton(onClick = {}, inTheCall = true) } }
        val word = RuntimeEnvironment.getApplication().getString(R.string.row_in_call_chip)
        val layouts = mutableListOf<TextLayoutResult>()
        compose.onNodeWithText(word, useUnmergedTree = true).fetchSemanticsNode()
            .config.getOrNull(SemanticsActions.GetTextLayoutResult)!!.action!!.invoke(layouts)
        return layouts.single().layoutInput.style.color
    }

    private fun assertReadable(dark: Boolean) {
        val fill = ConversationRowJoinCall.chipColor(inTheCall = true)

        assertThat(fill).isEqualTo(MeeshyPalette.Success)
        assertThat(MeeshyKitColor.contrast(drawnInk(dark), fill)).isAtLeast(4.5)
    }

    @Test
    fun `en clair, Dedans se lit sur son vert`() = assertReadable(dark = false)

    @Test
    fun `en sombre, Dedans se lit sur son vert`() = assertReadable(dark = true)

    @Test
    fun `Joindre garde son encre blanche sur la couleur primaire`() {
        assertThat(ConversationRowJoinCall.chipInk(inTheCall = false)).isEqualTo(MeeshyPalette.White)
    }
}
