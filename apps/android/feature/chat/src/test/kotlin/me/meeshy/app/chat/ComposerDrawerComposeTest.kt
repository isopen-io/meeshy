package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.chat.R
import me.meeshy.ui.R as UiR
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * La barre Android reproduit la vue cible d'iOS (#21965) : le (+) ouvre DIRECTEMENT le tiroir à onglets, une
 * feature n'a qu'une porte (sauf la caméra, qui en garde trois — G5), le tiroir reste ouvert pendant qu'on choisit et
 * le (+) porte le nombre de pièces.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ComposerDrawerComposeTest {

    @get:Rule
    val compose = createComposeRule()

    private val everything = ComposerAffordances(
        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
        canSendAudios = true, canSendLocations = true, canSendLinks = true,
    )

    private fun string(id: Int, vararg args: Any): String = RuntimeEnvironment.getApplication().getString(id, *args)

    @Composable
    private fun Composer(pendingAttachmentCount: Int = 0) {
        MeeshyTheme(darkTheme = false) {
            ChatComposer(
                draft = "", draftRevision = 0, canSend = false, isEditing = false,
                affordances = everything, slowMode = SlowModeState.UNTHROTTLED, replyBanner = null,
                clipboardContent = null, languageCode = "fr", accentColor = Color.Blue,
                onDraftChange = {}, onPickLanguage = {}, onSend = {}, onCancelEdit = {},
                onCancelReply = {}, onRemoveClipboard = {}, onPickFile = { _, _, _ -> },
                pendingAttachmentCount = pendingAttachmentCount,
                hasPendingAttachments = pendingAttachmentCount > 0,
                onPollRequest = {},
            )
        }
    }

    private fun openDrawer() {
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
    }

    @Test
    fun `un toucher sur (+) montre aussitôt les onglets Récents, Emoji et Plus`() {
        compose.setContent { Composer() }
        openDrawer()

        compose.onNodeWithText(string(UiR.string.composer_drawer_tab_recents)).assertIsDisplayed()
        compose.onNodeWithText(string(UiR.string.composer_drawer_tab_emoji)).assertIsDisplayed()
        compose.onNodeWithText(string(UiR.string.composer_drawer_tab_plus)).assertIsDisplayed()
    }

    @Test
    fun `l'onglet Plus sert la caméra (G5), ni vocal ni emoji — chacun a sa porte — ni sticker sans feuille servie`() {
        compose.setContent { Composer() }
        openDrawer()
        compose.onNodeWithText(string(UiR.string.composer_drawer_tab_plus)).performClick()
        compose.waitForIdle()

        compose.onNodeWithText(string(UiR.string.composer_attach_camera_tile)).assertIsDisplayed()
        compose.onNodeWithText(string(UiR.string.composer_attach_file_tile)).assertIsDisplayed()
        compose.onNodeWithText(string(UiR.string.poll_tile)).assertIsDisplayed()
        compose.onAllNodesWithText(string(UiR.string.composer_drawer_tab_emoji)).assertCountEquals(1)
        compose.onNodeWithText(string(UiR.string.composer_attach_sticker_tile)).assertDoesNotExist()
    }

    @Test
    fun `choisir une tuile laisse le tiroir ouvert (#22110)`() {
        compose.setContent { Composer() }
        openDrawer()
        compose.onNodeWithText(string(UiR.string.composer_drawer_tab_plus)).performClick()
        compose.waitForIdle()
        compose.onNodeWithText(string(UiR.string.poll_tile)).performClick()
        compose.waitForIdle()

        compose.onNodeWithText(string(UiR.string.composer_drawer_tab_plus)).assertIsDisplayed()
        compose.onNodeWithContentDescription(string(R.string.composer_show_keyboard), substring = true).assertIsDisplayed()
    }

    @Test
    fun `le (+) porte le nombre de pièces jointes et le dit (#22110)`() {
        compose.setContent { Composer(pendingAttachmentCount = 2) }
        val said = RuntimeEnvironment.getApplication().resources.getQuantityString(R.plurals.composer_plus_badge_count, 2, 2)

        compose.onNodeWithContentDescription(said, substring = true).assertExists()
    }

    @Test
    @Config(qualifiers = "w411dp-h891dp")
    fun `la rangée n'a plus de porte photothèque, la caméra l'ouvre par appui long, et VoiceOver par une action nommée (#22113)`() {
        compose.setContent { Composer() }

        compose.onNodeWithContentDescription(string(UiR.string.composer_attach_photo)).assertDoesNotExist()
        val camera = compose.onNodeWithContentDescription(string(R.string.composer_attach_camera)).assertIsDisplayed()
        val actions = camera.fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions).orEmpty()
        assertThat(actions.map { it.label }).contains(string(R.string.composer_panel_handle_open_library))
        camera.assert(SemanticsMatcher.keyIsDefined(SemanticsActions.OnLongClick))
    }
}
