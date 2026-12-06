package me.meeshy.app.calls

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.requiredWidth
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** #22292 — sur 360 dp (S8), en français, « Laisser un message » et « Raccrocher » tiennent entières côte à côte. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr-w360dp-h740dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CallEndedPillsNarrowTest {
    @get:Rule val rule = createComposeRule()

    @Test
    fun `a 360 dp les deux capsules et leurs libelles tiennent dans l'ecran`() {
        rule.setContent {
            MeeshyTheme {
                Box(Modifier.requiredWidth(360.dp)) { CallVoicemailOfferRow(onLeave = {}, onHangUp = {}) }
            }
        }

        for (label in listOf("Laisser un message", "Raccrocher")) {
            val node = rule.onNodeWithText(label, useUnmergedTree = true)
            val shown = node.getBoundsInRoot()
            val full = node.getUnclippedBoundsInRoot()
            assertThat(shown.right).isEqualTo(full.right)
            assertThat(full.left.value).isAtLeast(0f)
            assertThat(full.right.value).isAtMost(360f)
        }
    }
}
