package me.meeshy.app.stories

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * L'envoi en cours se dit dans le socle, comme sur iOS (`MeeshyComposerHost+Socle.publishCapsule`) : Publier porte la
 * valeur « Publication en cours » pour le lecteur d'écran, et le chevron du type de publication ne répond plus
 * (`ComposerPublishMenuRule.chevronIsEnabled(isPublishing:)`) — changer de format pendant que la composition part
 * n'aurait aucun effet sur ce qui part.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr")
class ScenePublishSocleSendingTest {

    @get:Rule
    val compose = createComposeRule()

    private fun show(isPublishing: Boolean, onChevron: () -> Unit) {
        compose.setContent {
            MeeshyTheme {
                ScenePublishSocle(
                    audience = SceneAudience(label = "Public", icon = MeeshyIcons.Globe),
                    onAudience = {},
                    publishLabel = "Publier la story",
                    canPublish = !isPublishing,
                    onPublish = {},
                    chevron = { SceneRoundButton(MeeshyIcons.ChevronDown, "Type de publication", onClick = onChevron) },
                    isPublishing = isPublishing,
                )
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `while the composition leaves, Publier tells the screen reader it is publishing`() {
        show(isPublishing = true, onChevron = {})

        compose.onNodeWithContentDescription("Publier la story")
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "Publication en cours"))
    }

    @Test
    fun `while the composition leaves, the format chevron does not answer`() {
        var opened = 0
        show(isPublishing = true, onChevron = { opened++ })

        compose.onNodeWithContentDescription("Type de publication").performClick()

        assertThat(opened).isEqualTo(0)
    }

    @Test
    fun `with nothing to publish, the socle keeps the audience and shows neither Publier nor its chevron`() {
        compose.setContent {
            MeeshyTheme {
                ScenePublishSocle(
                    audience = SceneAudience(label = "Public", icon = MeeshyIcons.Globe),
                    onAudience = {},
                    publishLabel = "Publier la story",
                    canPublish = false,
                    onPublish = {},
                    chevron = { SceneRoundButton(MeeshyIcons.ChevronDown, "Type de publication", onClick = {}) },
                    showsPublish = false,
                )
            }
        }

        compose.onNodeWithText("Public").assertExists()
        compose.onNodeWithContentDescription("Publier la story").assertDoesNotExist()
        compose.onNodeWithContentDescription("Type de publication").assertDoesNotExist()
    }

    @Test
    fun `at rest, the chevron answers and Publier carries no sending state`() {
        var opened = 0
        show(isPublishing = false, onChevron = { opened++ })

        compose.onNodeWithContentDescription("Type de publication").performClick()

        assertThat(opened).isEqualTo(1)
        compose.onNodeWithContentDescription("Publier la story")
            .assert(SemanticsMatcher.keyNotDefined(SemanticsProperties.StateDescription))
    }
}
