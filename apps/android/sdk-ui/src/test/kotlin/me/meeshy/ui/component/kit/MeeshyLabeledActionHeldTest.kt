package me.meeshy.ui.component.kit

import androidx.activity.ComponentActivity
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performTouchInput
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Une action libellée dont le geste est TENU par l'hôte (la tuile Talkie, #22546) : l'appui arrive jusqu'à l'hôte. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MeeshyLabeledActionHeldTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun `sans onClick, l appui maintenu arrive au geste de l hote`() {
        val presses = mutableListOf<Unit>()
        compose.setContent {
            MeeshyTheme {
                MeeshyLabeledAction(
                    title = "Talkie",
                    icon = MeeshyIcons.Mic,
                    onClick = null,
                    modifier = Modifier.pointerInput(Unit) { detectTapGestures(onPress = { presses += Unit }) },
                )
            }
        }

        compose.onNodeWithContentDescription("Talkie").performTouchInput {
            down(center)
            advanceEventTime(600)
            up()
        }

        assertThat(presses).hasSize(1)
    }

    @Test
    fun `sans onClick, l action reste un bouton actif pour TalkBack`() {
        compose.setContent {
            MeeshyTheme { MeeshyLabeledAction(title = "Talkie", icon = MeeshyIcons.Mic, onClick = null) }
        }

        compose.onNodeWithContentDescription("Talkie")
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button))
            .assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.Disabled))
    }
}
