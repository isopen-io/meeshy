package me.meeshy.app.chat

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.model.poll.PollCreateOutcome
import me.meeshy.sdk.model.poll.PollCreateRequest
import me.meeshy.sdk.model.poll.PollReading
import me.meeshy.sdk.model.poll.PollResults
import me.meeshy.sdk.model.poll.PollVoteOutcome
import me.meeshy.sdk.poll.PollGateway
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
 * L'onglet Sondage du panneau d'ajout EST le formulaire (#24440) : aucun bouton à toucher avant d'écrire la question ; le
 * brouillon survit aux onglets et aux hauteurs, « Envoyer » reste à l'écran, et le clavier ne cache pas le champ.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
class ComposerPollPageComposeTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private class Gateway : PollGateway {
        val created = mutableListOf<PollCreateRequest>()
        var outcome = PollCreateOutcome.SENT
        override val polls: StateFlow<Map<String, PollResults>> = MutableStateFlow(emptyMap())
        override suspend fun read(conversationId: String, messageId: String): PollReading = PollReading.Offline
        override suspend fun vote(conversationId: String, messageId: String, optionIds: List<String>) = PollVoteOutcome.DONE
        override suspend fun create(conversationId: String, request: PollCreateRequest): PollCreateOutcome {
            created += request
            return outcome
        }
    }

    private val gateway = Gateway()
    private val polls = ChatPollController(gateway).also {
        it.attach(
            object : ChatControllerHost {
                override val conversationId = "conv"
                override val scope = CoroutineScope(Dispatchers.Main.immediate)
                override val uiState: StateFlow<ChatUiState> = MutableStateFlow(ChatUiState(conversationId = "conv", encryptionMode = "server"))
                override val messages: StateFlow<List<LocalMessage>> = MutableStateFlow(emptyList())
                override fun reportError(message: String?) = Unit
            },
        )
    }

    private val everything = ComposerAffordances(
        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
        canSendAudios = true, canSendLocations = true, canSendLinks = true,
    )

    private val isTab = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab)

    private fun string(id: Int, vararg args: Any): String = RuntimeEnvironment.getApplication().getString(id, *args)

    @Composable
    private fun Screen() {
        MeeshyTheme(darkTheme = false) {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
                    ChatComposer(
                        draft = "", draftRevision = 0, canSend = false, isEditing = false,
                        affordances = everything, slowMode = SlowModeState.UNTHROTTLED, replyBanner = null,
                        clipboardContent = null, languageCode = "fr", accentColor = Color.Blue,
                        onDraftChange = {}, onPickLanguage = {}, onSend = {}, onCancelEdit = {},
                        onCancelReply = {}, onRemoveClipboard = {}, onPickFile = { _, _, _ -> },
                        pollPage = { current, onSent -> PollComposePage(current, polls, Color.Blue, onSent) }, panelLink = ComposerPanelHostLink(),
                    )
                }
            }
        }
    }

    private fun openTab(id: Int) {
        compose.onNode(hasContentDescription(string(id)) and isTab).performClick()
        compose.waitForIdle()
    }

    private fun openPollTab() {
        compose.setContent { Screen() }
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
        openTab(UiR.string.poll_tile)
    }

    private fun question() = compose.onNodeWithText(string(R.string.poll_compose_question))
    private fun option(position: Int) = compose.onNodeWithText(string(R.string.poll_compose_option, position))
    private fun send() = compose.onNodeWithTag(POLL_COMPOSE_SEND_TAG)
    private fun handle() = compose.onNodeWithContentDescription(string(R.string.composer_panel_handle_label))

    private fun fill() {
        question().performTextInput("Où ?")
        option(1).performScrollTo().performTextInput("Ici")
        option(2).performScrollTo().performTextInput("Là")
        compose.waitForIdle()
    }

    /** Le clavier du système, tel que la fenêtre le dit : sa hauteur, ou rien. */
    private fun keyboard(heightDp: Int) {
        compose.runOnUiThread {
            val insets = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, heightDp))
                .setVisible(WindowInsetsCompat.Type.ime(), heightDp > 0)
                .build()
            ViewCompat.dispatchApplyWindowInsets(compose.activity.window.decorView, insets)
        }
        compose.waitForIdle()
    }

    @Test
    fun `l'onglet Sondage montre le champ de question tout de suite, sans bouton intermédiaire`() {
        openPollTab()

        question().assertIsDisplayed()
        question().assertIsNotFocused()
        compose.onNodeWithText(string(UiR.string.composer_drawer_door_poll)).assertDoesNotExist()
        send().assertIsDisplayed()
        send().assertIsNotEnabled()
    }

    @Test
    fun `TalkBack annonce « Nouveau sondage » quand l'onglet se montre, jamais depuis une page voisine montée d'avance`() {
        val announced = SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, string(R.string.poll_compose_title))
        openPollTab()
        compose.onNode(announced).assertExists()

        openTab(UiR.string.composer_attach_contact)
        question().assertExists()
        compose.onNode(announced).assertDoesNotExist()
    }

    @Test
    fun `panneau posé, la question commence sous le trait et les choix la suivent sans blanc, jusqu'à « Envoyer »`() {
        openPollTab()

        val handle = handle().getUnclippedBoundsInRoot()
        val asked = question().getUnclippedBoundsInRoot()
        val first = option(1).getUnclippedBoundsInRoot()
        val second = option(2).getUnclippedBoundsInRoot()
        assertThat((handle.bottom - handle.top).value).isAtLeast(48f)
        assertThat((asked.top - handle.top).value).isWithin(1f).of(26f)
        assertThat((first.top - asked.bottom).value).isWithin(1f).of(0f)
        assertThat((second.top - first.bottom).value).isWithin(1f).of(0f)
        assertThat((second.bottom - asked.top).value).isAtMost(3 * (asked.bottom - asked.top).value + 1f)
        compose.onNodeWithText(string(R.string.poll_compose_options)).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.poll_compose_options)).assertExists()
    }

    @Test
    fun `fermé par la croix du plein écran, le sondage commencé est retrouvé à la réouverture`() {
        openPollTab()
        question().performTextInput("Où ?")
        handle().performTouchInput {
            down(center)
            repeat(20) { moveBy(Offset(0f, -40.dp.toPx()), delayMillis = 16) }
            up()
        }
        compose.waitForIdle()
        compose.onNode(hasContentDescription(string(R.string.composer_panel_handle_close)) and hasClickAction()).performClick()
        compose.waitForIdle()
        handle().assertDoesNotExist()

        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
        openTab(UiR.string.poll_tile)
        compose.onNodeWithText("Où ?").assertIsDisplayed()
        assertThat(gateway.created).isEmpty()
    }

    @Test
    fun `le brouillon survit au changement d'onglet, qui rend aussi le clavier`() {
        openPollTab()
        fill()
        option(2).assertIsFocused()

        openTab(UiR.string.composer_attach_contact)
        openTab(UiR.string.poll_tile)

        question().performScrollTo().assertTextContains("Où ?")
        option(2).performScrollTo().assertTextContains("Là")
        option(2).assertIsNotFocused()
    }

    @Test
    fun `« Envoyer » reste à l'écran, envoie une fois et referme le panneau sur un formulaire neuf`() {
        openPollTab()
        fill()

        send().assertIsDisplayed()
        send().assertIsEnabled()
        send().performClick()
        compose.waitForIdle()

        assertThat(gateway.created.map { it.question }).containsExactly("Où ?")
        handle().assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
        openTab(UiR.string.poll_tile)
        compose.onNodeWithText("Où ?").assertDoesNotExist()
        send().assertIsNotEnabled()
    }

    @Test
    fun `un envoi manqué garde le brouillon, le panneau, et se dit à côté du bouton`() {
        gateway.outcome = PollCreateOutcome.OFFLINE
        openPollTab()
        fill()

        send().performClick()
        compose.waitForIdle()

        compose.onNodeWithText(string(R.string.poll_compose_offline)).assertIsDisplayed()
        question().performScrollTo().assertTextContains("Où ?")
        handle().assertIsDisplayed()
    }

    @Test
    fun `le clavier levé, le champ touché reste entier au-dessus de lui, puis le panneau reprend sa hauteur`() {
        openPollTab()
        val rest = handle().getUnclippedBoundsInRoot().top
        val window = compose.onNodeWithContentDescription(string(UiR.string.composer_add_panel_label)).getUnclippedBoundsInRoot().bottom
        option(2).performScrollTo().performClick()
        keyboard(336)

        val field = option(2).getUnclippedBoundsInRoot()
        assertThat(field.bottom.value).isAtMost(window.value - 336 + 16)
        assertThat(field.top.value).isAtLeast(handle().getUnclippedBoundsInRoot().bottom.value - 1)
        option(2).assertIsDisplayed()
        send().assertIsDisplayed()
        option(2).assertIsFocused()

        keyboard(0)
        option(2).assertIsNotFocused()
        assertThat(handle().getUnclippedBoundsInRoot().top.value).isWithin(1f).of(rest.value)
    }
}
