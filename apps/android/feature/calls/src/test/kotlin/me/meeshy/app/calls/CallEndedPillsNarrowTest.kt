package me.meeshy.app.calls

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.requiredWidth
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.sdk.model.call.CallEndedChoice
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * #22292 — sur 360 dp (S8), en français, « Laisser un message » et « Fermer » tiennent entières côte à côte : aucun
 * libellé n'est tronqué dans sa capsule, et les capsules gardent 16 dp des bords de l'écran.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr-w360dp-h740dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CallEndedPillsNarrowTest {
    @get:Rule val rule = createComposeRule()

    @Test
    fun `a 360 dp les deux capsules et leurs libelles tiennent dans l'ecran`() {
        rule.setContent {
            MeeshyTheme {
                Box(Modifier.requiredWidth(360.dp)) {
                    CallEndedChoicesRow(
                        listOf(CallEndedChoice.LeaveMessage, CallEndedChoice.Close),
                        onRetry = {},
                        onLeave = {},
                        onClose = {},
                    )
                }
            }
        }

        for (label in listOf("Laisser un message", "Fermer")) {
            val node = rule.onNodeWithText(label, useUnmergedTree = true)
            val shown = node.getBoundsInRoot()
            val full = node.getUnclippedBoundsInRoot()
            assertThat(shown.right).isEqualTo(full.right)
            assertThat(full.left.value).isAtLeast(16f)
            assertThat(full.right.value).isAtMost(344f)
            val layouts = mutableListOf<TextLayoutResult>()
            node.fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action?.invoke(layouts)
            val layout = layouts.single()
            assertWithMessage("$label est abrégé").that(layout.isLineEllipsized(0)).isFalse()
            assertThat(layout.lineCount).isEqualTo(1)
        }
    }
}
