package me.meeshy.app.chat

import androidx.core.app.ActivityOptionsCompat
import androidx.compose.runtime.CompositionLocalProvider
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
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
 * La barre Android reproduit la vue cible d'iOS (#21965, #24434) : le (+) déplie DIRECTEMENT le panneau d'ajout, ses
 * onglets en bas — chaque tuile de l'ancien « Plus » est devenue un onglet, Récents et Emoji sont retenus —, une feature
 * n'a qu'une porte (sauf la caméra, qui en garde trois — G5), le panneau reste ouvert pendant qu'on choisit et le (+)
 * porte le nombre de pièces.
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
                pollPage = { _, onSent -> PollComposeProbe(onSent) },
            )
        }
    }

    private fun openDrawer() {
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
    }

    private val isTab = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab)

    private fun tab(id: Int) = compose.onNode(hasContentDescription(string(id)) and isTab)

    private fun shownTabs(): List<String> = compose.onAllNodes(isTab).fetchSemanticsNodes()
        .map { it.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty().joinToString() }

    private fun openTab(id: Int) {
        tab(id).performClick()
        compose.waitForIdle()
    }

    @Test
    fun `un toucher sur (+) déplie le panneau, ses onglets dans l'ordre de la planche — ni Récents, ni Emoji, ni Plus`() {
        compose.setContent { Composer() }
        openDrawer()

        assertThat(shownTabs()).containsExactly(
            string(UiR.string.composer_drawer_tab_gallery),
            string(UiR.string.composer_drawer_tab_meeshy),
            string(UiR.string.poll_tile),
            string(UiR.string.composer_attach_contact),
        ).inOrder()
        tab(UiR.string.composer_drawer_tab_gallery).assertIsDisplayed()
    }

    @Test
    fun `chaque onglet ouvre ce que sa tuile ouvrait, et aucun Stickers sans feuille servie`() {
        compose.setContent { Composer() }
        openDrawer()

        openTab(UiR.string.composer_drawer_tab_meeshy)
        compose.onNodeWithText(string(UiR.string.composer_drawer_door_files)).assertIsDisplayed()
        openTab(UiR.string.poll_tile)
        compose.onNodeWithText(string(R.string.poll_compose_question)).assertIsDisplayed()
        compose.onNodeWithText(string(UiR.string.composer_drawer_door_poll)).assertDoesNotExist()
        openTab(UiR.string.composer_attach_contact)
        compose.onNodeWithText(string(UiR.string.composer_drawer_door_contact)).assertIsDisplayed()
        tab(UiR.string.composer_drawer_tab_stickers).assertDoesNotExist()
    }

    @Test
    fun `choisir une porte laisse le panneau ouvert (#22110)`() {
        val launched = mutableListOf<Any?>()
        val owner = object : ActivityResultRegistryOwner {
            override val activityResultRegistry = object : ActivityResultRegistry() {
                override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
                    launched += input
                }
            }
        }
        compose.setContent { CompositionLocalProvider(LocalActivityResultRegistryOwner provides owner) { Composer() } }
        openDrawer()
        openTab(UiR.string.composer_drawer_tab_meeshy)
        compose.onNodeWithText(string(UiR.string.composer_drawer_door_files)).performClick()
        compose.waitForIdle()

        assertThat(launched).containsExactly("*/*")
        tab(UiR.string.composer_drawer_tab_meeshy).assertIsDisplayed()
        compose.onNodeWithContentDescription(string(R.string.composer_show_keyboard), substring = true).assertIsDisplayed()
    }

    @Test
    fun `le panneau s'ouvre sur la Galerie, qui porte en haut la puce Caméra (G5)`() {
        compose.setContent { Composer() }
        openDrawer()

        compose.onNode(
            hasContentDescription(string(UiR.string.composer_attach_camera_tile)) and
                SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button) and
                hasAnyAncestor(hasContentDescription(string(UiR.string.composer_add_panel_label))),
        ).assertIsDisplayed()
        tab(UiR.string.composer_drawer_tab_gallery).assert(SemanticsMatcher.expectValue(SemanticsProperties.Selected, true))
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
