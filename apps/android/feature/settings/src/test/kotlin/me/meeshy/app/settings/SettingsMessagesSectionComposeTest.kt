package me.meeshy.app.settings

import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.settings.SettingsHubCatalog
import me.meeshy.sdk.model.settings.SettingsHubSectionId
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Le bloc Messages des Réglages (#22911, D4 #22886, iOS `SettingsBlockID.messages`) : un interrupteur « Réponses
 * suggérées », activé par défaut, dont le (i) dit en une ligne que ni les messages ni les suggestions ne quittent
 * l'appareil — sans promettre plus, des compteurs d'usage sans texte pouvant partir (D9 #22891).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SettingsMessagesSectionComposeTest {

    @get:Rule
    val compose = createComposeRule()

    private val rows = SettingsHubCatalog.sections().first { it.id == SettingsHubSectionId.MESSAGES }.rows

    private fun show(suggestedReplies: Boolean, onChange: (Boolean) -> Unit = {}) {
        compose.setContent {
            MeeshyTheme { SettingsMessagesCard(rows, suggestedReplies = suggestedReplies, onSuggestedReplies = onChange) }
        }
        compose.waitForIdle()
    }

    @Test
    fun `the block shows its header and an active switch, and the switch writes the choice`() {
        val choices = mutableListOf<Boolean>()
        show(suggestedReplies = true) { choices += it }

        compose.onNodeWithText("MESSAGES").assertExists()
        compose.onNodeWithText("Suggested replies").assertExists()
        compose.onNode(isToggleable()).assertIsOn().performClick()

        assertThat(choices).containsExactly(false)
    }

    @Test
    fun `the block takes the tint of the iOS messages block`() {
        val source = SettingsResourceTree.kotlinSources().first { it.name == "SettingsMessagesSection.kt" }.readText()

        assertThat(source).contains("MeeshyPalette.TileSky")
    }

    @Test
    fun `a switch turned off says so`() {
        show(suggestedReplies = false)

        compose.onNode(isToggleable()).assertIsOff()
    }

    @Test
    fun `the (i) is named by its question and says that neither messages nor suggestions leave the device`() {
        show(suggestedReplies = true)

        compose.onNodeWithContentDescription("Where are suggested replies created?", useUnmergedTree = true).performClick()
        compose.waitForIdle()

        compose.onNodeWithText("Created and discarded on your device: neither messages nor suggestions leave it.").assertExists()
    }
}
