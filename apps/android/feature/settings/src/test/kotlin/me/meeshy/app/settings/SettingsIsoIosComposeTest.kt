package me.meeshy.app.settings

import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.UserNotificationPreferences
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Les Réglages Android tels qu'iOS les montre : le pli des annexes, le pied, et rien de grisé (#22322). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SettingsIsoIosComposeTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun `le pli replie dit ce qu il contient sans le monter, un toucher le deplie`() {
        compose.setContent {
            MeeshyTheme {
                var unfolded by remember { mutableStateOf(false) }
                SettingsAnnexFold(unfolded = unfolded, summary = "Help · About", onToggle = { unfolded = !unfolded }) {
                    Text("Licences")
                }
            }
        }
        compose.onNodeWithText("Help · About").assertExists()
        compose.onNodeWithText("Licences").assertDoesNotExist()

        compose.onNodeWithText("More settings").performClick()

        compose.onNodeWithText("Licences").assertExists()
    }

    @Test
    fun `la rangee notifications se lit sans phrase d explication, comme iOS`() {
        val rows = me.meeshy.sdk.model.settings.SettingsHubCatalog.sections()
            .first { it.id == me.meeshy.sdk.model.settings.SettingsHubSectionId.NOTIFICATIONS }.rows
        compose.setContent { MeeshyTheme { SettingsNotificationsSection(rows) {} } }

        compose.onNodeWithText("Sounds, vibrations and what you're notified about").assertDoesNotExist()
    }

    @Test
    fun `l epure garde les explications du hub sous leur budget - aucune cle d aide pour notifications ni suppression`() {
        val keys = SettingsResourceTree.entriesOf(null).keys
        assertThat(keys).doesNotContain("settings_notifications_open_hint")
        assertThat(keys).doesNotContain("settings_delete_account_hint")
    }

    @Test
    fun `supprimer le compte est un bouton seul qui ouvre la suppression`() {
        var opened = 0
        compose.setContent { MeeshyTheme { SettingsDeleteAccountButton(enabled = true) { opened++ } } }

        compose.onNodeWithText("Delete account").performClick()

        assertThat(opened).isEqualTo(1)
    }

    @Test
    fun `ne pas deranger reste reglable quand le push est coupe, comme sur iOS`() {
        var toggled: Boolean? = null
        compose.setContent {
            MeeshyTheme {
                DndScheduleRows(
                    notifications = UserNotificationPreferences(pushEnabled = false, dndEnabled = false),
                    onSetEnabled = { toggled = it },
                    onSetStart = { _, _ -> },
                    onSetEnd = { _, _ -> },
                    onToggleDay = {},
                )
            }
        }

        compose.onNodeWithText("Do not disturb").assertIsEnabled().performClick()

        assertThat(toggled).isTrue()
    }

    @Test
    fun `l export ne montre aucun interrupteur fige pour le profil`() {
        compose.setContent {
            MeeshyTheme {
                DataExportContentSection(includeMessages = true, includeContacts = false, onToggleMessages = {}, onToggleContacts = {})
            }
        }

        compose.onNodeWithText("Profile (always included)").assertDoesNotExist()
        compose.onNodeWithText("Messages").assertIsEnabled()
    }

    @Test
    fun `la section chiffrement de la confidentialite ouvre mes appareils chiffres`() {
        var opened = 0
        compose.setContent { MeeshyTheme { PrivacyEncryptionSection(onOpenEncryptedDevices = { opened++ }) } }

        compose.onNodeWithText("My encrypted devices").performClick()

        assertThat(opened).isEqualTo(1)
    }
}
