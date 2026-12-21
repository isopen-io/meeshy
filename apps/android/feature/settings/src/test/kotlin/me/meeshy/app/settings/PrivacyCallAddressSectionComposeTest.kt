package me.meeshy.app.settings

import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.app.settings.SettingsResourceTree as Tree
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * « Appels » de la Confidentialité (#22325, iOS `PrivacySettingsView.callsSection`) : une bascule « Masquer mon adresse
 * IP », coupée par défaut, sous l'en-tête Appels, à la place qu'iOS lui donne — après les données, juste avant le
 * chiffrement — et dans la teinte de la section iOS (`MeeshyColors.tileBlueHex`).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PrivacyCallAddressSectionComposeTest {

    @get:Rule
    val compose = createComposeRule()

    private fun show(hidesAddress: Boolean, onChange: (Boolean) -> Unit = {}) {
        compose.setContent {
            MeeshyTheme { PrivacyCallAddressSection(hidesAddress = hidesAddress, onChange = onChange) }
        }
        compose.waitForIdle()
    }

    private fun source(file: String): String = Tree.kotlinSources().first { it.name == file }.readText()

    @Test
    fun `la section coupee montre son en-tete et sa bascule, et la bascule ecrit le choix`() {
        val choices = mutableListOf<Boolean>()
        show(hidesAddress = false) { choices += it }

        compose.onNodeWithText("CALLS").assertExists()
        compose.onNode(isToggleable()).assertIsOff().performClick()

        assertThat(choices).containsExactly(true)
    }

    @Test
    fun `la section active dit son etat et son (i) est nomme par la question`() {
        show(hidesAddress = true)

        compose.onNode(isToggleable()).assertIsOn()
        compose.onNodeWithContentDescription("What does “Hide my IP address” do?", useUnmergedTree = true).assertExists()
    }

    @Test
    fun `la section Appels se pose apres les donnees et juste avant le chiffrement, comme iOS`() {
        val screen = source("PrivacySettingsScreen.kt")

        assertThat(screen).containsMatch("""callAddressSection\(state\)\s*PrivacyEncryptionSection\(""")
        assertThat(screen).doesNotContainMatch("""locationSection\(state\)\s*callAddressSection\(state\)""")
    }

    @Test
    fun `la section prend la teinte de la section Appels iOS`() {
        assertThat(source("PrivacyCallAddressSection.kt")).contains("MeeshyPalette.TileBlue")
    }
}
