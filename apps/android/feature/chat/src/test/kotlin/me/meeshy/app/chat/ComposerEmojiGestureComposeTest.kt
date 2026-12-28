package me.meeshy.app.chat

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.ui.R as UiR
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * L'appui long sur l'emoji de la barre (#26281, § C3, F1 et F2 de la planche de la barre de saisie) : le panneau d'ajout,
 * en grand, sur l'onglet Emoji, que le (+) n'offre jamais (#23181).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
class ComposerEmojiGestureComposeTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val everything = ComposerAffordances(
        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
        canSendAudios = true, canSendLocations = true, canSendLinks = true,
    )
    private val link = ComposerPanelHostLink()
    private var draft by mutableStateOf("Bonjour")
    private val isTab = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab)

    private fun string(id: Int, vararg args: Any): String = RuntimeEnvironment.getApplication().getString(id, *args)
    private fun waitFor(condition: () -> Boolean) = compose.waitUntil(5_000) { compose.waitForIdle(); condition() }
    private fun shown(text: String) = compose.onAllNodes(hasText(text)).fetchSemanticsNodes().isNotEmpty()
    private fun tab(id: Int) = compose.onNode(hasContentDescription(string(id)) and isTab)
    private fun handle() = compose.onNodeWithContentDescription(string(R.string.composer_panel_handle_label))
    private fun handleTop(): Dp = handle().getUnclippedBoundsInRoot().top
    private fun emojiDoor() = compose.onNodeWithContentDescription(string(R.string.composer_emoji_door))
    private fun plus() = compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true)

    private fun show(editing: Boolean = false) {
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(LocalReduceMotion provides true) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
                        ChatComposer(
                            draft = draft, draftRevision = 0, canSend = true, isEditing = editing,
                            affordances = everything, slowMode = SlowModeState.UNTHROTTLED, replyBanner = null,
                            clipboardContent = null, languageCode = "fr", accentColor = Color.Blue,
                            onDraftChange = { draft = it }, onPickLanguage = {}, onSend = {}, onCancelEdit = {},
                            onCancelReply = {}, onRemoveClipboard = {}, onPickFile = { _, _, _ -> },
                            pollPage = { _, onSent -> PollComposeProbe(onSent) }, panelLink = link,
                        )
                    }
                }
            }
        }
        compose.waitForIdle()
    }

    private fun holdEmoji() {
        emojiDoor().performTouchInput { longClick() }
        compose.waitForIdle()
    }

    private fun drag(by: Dp) {
        handle().performTouchInput {
            down(center)
            repeat(20) { moveBy(Offset(0f, by.toPx() / 20), delayMillis = 16) }
            advanceEventTime(300)
            up()
        }
        compose.waitForIdle()
    }

    private fun back() {
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
    }

    @Test
    fun `le toucher court ouvre la rangée d'emojis, sans panneau`() {
        show()
        emojiDoor().performClick()
        compose.waitForIdle()
        compose.onNodeWithTag(COMPOSER_EMOJI_RAIL_TAG).assertIsDisplayed()
        handle().assertDoesNotExist()
    }

    @Test
    fun `l'appui long ouvre l'onglet Emoji, plus haut que le (+), son champ de recherche visible`() {
        show()
        plus().performClick()
        compose.waitForIdle()
        val attached = handleTop()
        back()
        handle().assertDoesNotExist()

        holdEmoji()
        tab(UiR.string.composer_drawer_tab_emoji).assertIsSelected()
        assertThat((attached - handleTop()).value).isGreaterThan(100f)
        compose.onNodeWithText("Bonjour").assertIsDisplayed()
        compose.onNodeWithContentDescription(string(UiR.string.emoji_search)).assertIsDisplayed()
    }

    @Test
    fun `le (+) de la rangée ouvre le même onglet`() {
        show()
        emojiDoor().performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription(string(R.string.composer_emoji_large)).performClick()
        compose.waitForIdle()
        tab(UiR.string.composer_drawer_tab_emoji).assertIsSelected()
        compose.onNodeWithTag(COMPOSER_EMOJI_RAIL_TAG).assertDoesNotExist()
    }

    @Test
    fun `panneau déjà ouvert, l'appui long y passe à l'onglet Emoji, et y revient après un autre onglet`() {
        show()
        plus().performClick()
        compose.waitForIdle()
        val attached = handleTop()
        repeat(2) {
            tab(UiR.string.poll_tile).performScrollTo().performClick()
            compose.waitForIdle()
            tab(UiR.string.poll_tile).assertIsSelected()
            holdEmoji()
            tab(UiR.string.composer_drawer_tab_emoji).assertIsSelected()
            assertThat((attached - handleTop()).value).isGreaterThan(100f)
        }
    }

    @Test
    fun `un emoji choisi rejoint le texte, qui reste, et le panneau reste ouvert`() {
        show()
        holdEmoji()
        compose.onNode(hasContentDescription(string(UiR.string.emoji_category_animals)) and isTab).performScrollTo().performClick()
        waitFor { shown(CAT) }
        compose.onNodeWithText(CAT).performClick()
        compose.waitForIdle()
        assertThat(draft).isEqualTo("Bonjour$CAT")
        tab(UiR.string.composer_drawer_tab_emoji).assertIsSelected()
    }

    @Test
    fun `le retour système ferme le panneau et garde le texte, puis le (+) ne montre pas l'onglet Emoji`() {
        show()
        holdEmoji()
        handle().assertIsDisplayed()
        back()
        handle().assertDoesNotExist()
        compose.onNodeWithText("Bonjour").assertIsDisplayed()

        plus().performClick()
        compose.waitForIdle()
        handle().assertIsDisplayed()
        tab(UiR.string.composer_drawer_tab_emoji).assertDoesNotExist()
    }

    @Test
    fun `en plein écran, le retour rend la hauteur d'avant et la croix ferme`() {
        show()
        holdEmoji()
        val large = handleTop()
        drag((-800).dp)
        assertThat(link.whole).isTrue()
        back()
        assertThat(handleTop().value).isWithin(0.5f).of(large.value)

        drag((-800).dp)
        compose.onNode(hasContentDescription(string(CLOSE)) and hasClickAction()).performClick()
        compose.waitForIdle()
        handle().assertDoesNotExist()
        compose.onNodeWithText("Bonjour").assertIsDisplayed()
    }

    @Test
    fun `en modification, sans panneau d'ajout, l'appui long garde les emojis sous la barre`() {
        show(editing = true)
        holdEmoji()
        compose.onNode(hasContentDescription(string(UiR.string.emoji_category_animals)) and isTab).assertExists()
        handle().assertDoesNotExist()
    }

    private companion object {
        const val CAT = "🐱"
        val CLOSE = R.string.composer_panel_handle_close
    }
}
