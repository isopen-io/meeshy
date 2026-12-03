package me.meeshy.app.contacts

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.text.AnnotatedString
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Un ami s'affiche sous le nom que le carnet lui donne, et ce nom se change ou se vide (#21419). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ContactNameRenameTest {

    @get:Rule
    val compose = createComposeRule()

    private fun text(id: Int): String = RuntimeEnvironment.getApplication().getString(id)

    private fun friend(contactName: String? = null) =
        FriendRequestUser(id = "u1", username = "alice", displayName = "Alice Cooper", contactName = contactName)

    @Test
    fun `un ami s'affiche sous le nom du carnet, pas sous son nom de profil`() {
        compose.setContent { MeeshyTheme { FriendRow(friend = friend("Maman"), moodEmoji = null, onClick = {}) } }

        compose.onNodeWithText("Maman").assertExists()
        compose.onNodeWithText("Alice Cooper").assertDoesNotExist()
    }

    @Test
    fun `sans nom de carnet, un ami garde son nom de profil`() {
        compose.setContent { MeeshyTheme { FriendRow(friend = friend(), moodEmoji = null, onClick = {}) } }

        compose.onNodeWithText("Alice Cooper").assertExists()
    }

    @Test
    fun `un appui long sur un ami propose Renommer, sans ouvrir sa fiche`() {
        var opened = 0
        var renamed = 0
        compose.setContent {
            MeeshyTheme { FriendRow(friend = friend(), moodEmoji = null, onClick = { opened++ }, onRename = { renamed++ }) }
        }

        compose.onNodeWithText("Alice Cooper").performTouchInput { longClick() }
        compose.onNodeWithText(text(R.string.contacts_rename_action)).performClick()

        assertThat(renamed).isEqualTo(1)
        assertThat(opened).isEqualTo(0)
    }

    @Test
    fun `le dialogue porte le nom deja donne et valide le texte saisi`() {
        val saved = mutableListOf<String>()
        compose.setContent {
            MeeshyTheme { ContactNameDialog(friend = friend("Maman"), onSave = { saved += it }, onDismiss = {}) }
        }

        compose.onNodeWithTag(CONTACT_NAME_FIELD_TAG).assertTextContains("Maman")
        compose.onNodeWithTag(CONTACT_NAME_FIELD_TAG).performTextReplacement("Mamie")
        compose.onNodeWithText(text(R.string.contacts_rename_save)).performClick()

        assertThat(saved).containsExactly("Mamie")
    }

    @Test
    fun `valider le champ vide rend un texte vide, qui retire le nom`() {
        val saved = mutableListOf<String>()
        compose.setContent {
            MeeshyTheme { ContactNameDialog(friend = friend("Maman"), onSave = { saved += it }, onDismiss = {}) }
        }

        compose.onNodeWithTag(CONTACT_NAME_FIELD_TAG).performTextClearance()
        compose.onNodeWithText(text(R.string.contacts_rename_save)).performClick()

        assertThat(saved).containsExactly("")
    }

    @Test
    fun `sans nom personnel, le champ est vide et le nom de profil s'y lit en filigrane`() {
        val saved = mutableListOf<String>()
        compose.setContent {
            MeeshyTheme { ContactNameDialog(friend = friend(), onSave = { saved += it }, onDismiss = {}) }
        }

        compose.onNodeWithTag(CONTACT_NAME_FIELD_TAG)
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.EditableText, AnnotatedString("")))
        compose.onNodeWithText("Alice Cooper", useUnmergedTree = true).assertExists()

        compose.onNodeWithText(text(R.string.contacts_rename_save)).performClick()

        assertThat(saved).containsExactly("")
    }
}
