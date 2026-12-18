package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.sdk.model.EphemeralChoice
import me.meeshy.sdk.model.EphemeralDuration
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** The composer's doors on its one line (iOS planche of 2026-12-17), and what each gesture asks of the host. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ChatComposerParityTest {

    @get:Rule
    val compose = createComposeRule()

    private val everything = ComposerAffordances(
        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
        canSendAudios = true, canSendLocations = true, canSendLinks = true,
    )

    private fun string(id: Int, vararg args: Any): String = RuntimeEnvironment.getApplication().getString(id, *args)

    @Composable
    private fun Composer(
        affordances: ComposerAffordances = everything,
        slowMode: SlowModeState = SlowModeState.UNTHROTTLED,
        draft: String = "",
        onSend: () -> Unit = {},
        foldable: Boolean = false,
        startsMinimized: Boolean = false,
        onMinimizedChange: (Boolean) -> Unit = {},
        isEditing: Boolean = false,
        replyBanner: ComposerReplyBanner? = null,
        effects: MessageEffects = MessageEffects(),
        onToggleEffect: (Long) -> Unit = {},
        onSelectEphemeralChoice: (EphemeralChoice?) -> Unit = {},
        onDraftChange: (String) -> Unit = {},
        offersMentions: Boolean = false,
    ) {
        MeeshyTheme(darkTheme = false) {
            ChatComposer(
                draft = draft, draftRevision = 0, canSend = draft.isNotBlank(), isEditing = isEditing,
                affordances = affordances, slowMode = slowMode, replyBanner = replyBanner,
                clipboardContent = null, languageCode = "fr", accentColor = Color.Blue,
                onDraftChange = onDraftChange, onPickLanguage = {}, onSend = onSend, onCancelEdit = {},
                onCancelReply = {}, onRemoveClipboard = {}, onPickFile = { _, _, _ -> },
                foldable = foldable, startsMinimized = startsMinimized, onMinimizedChange = onMinimizedChange,
                editingOriginalText = if (isEditing) "Ancien texte" else null,
                effects = effects, onToggleEffect = onToggleEffect, onSelectEphemeralChoice = onSelectEphemeralChoice,
                offersMentions = offersMentions,
            )
        }
    }

    private fun customActionLabels(description: String): List<String> =
        compose.onNodeWithContentDescription(description).fetchSemanticsNode().config
            .getOrElse(SemanticsActions.CustomActions) { emptyList() }
            .map { it.label }

    private fun runCustomAction(description: String, label: String) {
        val action = compose.onNodeWithContentDescription(description).fetchSemanticsNode().config[SemanticsActions.CustomActions]
            .first { it.label == label }
        compose.runOnUiThread { action.action() }
        compose.waitForIdle()
    }

    @Test
    fun `a read-only guest sees the lock notice and no input`() {
        compose.setContent { Composer(affordances = everything.copy(canSendText = false)) }
        compose.onNodeWithText(string(R.string.chat_composer_read_only)).assertIsDisplayed()
        compose.onNodeWithContentDescription(string(R.string.chat_send)).assertDoesNotExist()
    }

    @Test
    fun `slow mode shows the countdown above the field`() {
        compose.setContent {
            Composer(slowMode = SlowModeState(isActive = true, canSend = false, remainingSeconds = 7), draft = "x")
        }
        compose.onNodeWithText(string(R.string.chat_slow_mode_wait, 7)).assertIsDisplayed()
    }

    @Test
    fun `the field, the attach door and the effects door are present`() {
        compose.setContent { Composer() }
        compose.onNode(hasSetTextAction()).assertIsDisplayed()
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open)).assertIsDisplayed()
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).assertIsDisplayed()
    }

    @Test
    fun `the send door sends a non-blank draft`() {
        var sent = 0
        compose.setContent { Composer(draft = "Bonjour", onSend = { sent += 1 }) }
        compose.onNodeWithContentDescription(string(R.string.chat_send)).performClick()
        assertThat(sent).isEqualTo(1)
    }

    @Test
    fun `minimize from the plus folds the bar into a bubble that unfolds it back`() {
        compose.setContent { Composer(foldable = true) }
        compose.onNodeWithContentDescription(string(R.string.composer_unfold)).assertDoesNotExist()
        runCustomAction(string(R.string.chat_attach_open), string(R.string.composer_reduce))
        compose.onNodeWithContentDescription(string(R.string.composer_unfold)).assertIsDisplayed()
        compose.onNode(hasSetTextAction()).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.composer_unfold)).performClick()
        compose.waitForIdle()
        compose.onNode(hasSetTextAction()).assertIsDisplayed()
    }

    @Test
    fun `no chevron sits on the line, and the plus only minimizes a foldable bar`() {
        compose.setContent { Composer(foldable = false) }
        assertThat(customActionLabels(string(R.string.chat_attach_open))).doesNotContain(string(R.string.composer_reduce))
        assertThat(customActionLabels(string(R.string.chat_attach_open))).contains(string(R.string.composer_attach_camera))
    }

    @Test
    fun `the send button minimizes too once there is something to send`() {
        compose.setContent { Composer(foldable = true, draft = "Bonjour") }
        assertThat(customActionLabels(string(R.string.chat_send))).contains(string(R.string.composer_reduce))
    }

    @Test
    fun `a bar left folded in this conversation opens folded`() {
        compose.setContent { Composer(foldable = true, startsMinimized = true) }
        compose.onNodeWithContentDescription(string(R.string.composer_unfold)).assertIsDisplayed()
        compose.onNode(hasSetTextAction()).assertDoesNotExist()
    }

    @Test
    fun `folding then unfolding reports each state to remember it`() {
        val reported = mutableListOf<Boolean>()
        compose.setContent { Composer(foldable = true, onMinimizedChange = { reported += it }) }
        runCustomAction(string(R.string.chat_attach_open), string(R.string.composer_reduce))
        compose.onNodeWithContentDescription(string(R.string.composer_unfold)).performClick()
        compose.waitForIdle()
        assertThat(reported.last()).isFalse()
        assertThat(reported).contains(true)
    }

    @Test
    fun `the wand opens its menu and blur checks in place`() {
        val toggled = mutableListOf<Long>()
        compose.setContent { Composer(onToggleEffect = { toggled += it }) }
        compose.onNodeWithTag(COMPOSER_WAND_MENU_TAG).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).performClick()
        compose.onNodeWithTag(COMPOSER_WAND_MENU_TAG).assertIsDisplayed()
        compose.onNodeWithText(string(R.string.chat_effect_blurred)).performClick()
        assertThat(toggled).containsExactly(MessageEffectFlags.BLURRED)
        compose.onNodeWithTag(COMPOSER_WAND_MENU_TAG).assertIsDisplayed()
    }

    @Test
    fun `checking ephemeral arms fifteen seconds and shows its duration bar`() {
        val chosen = mutableListOf<EphemeralChoice?>()
        compose.setContent { Composer(onSelectEphemeralChoice = { chosen += it }) }
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).performClick()
        compose.onNodeWithText(string(R.string.chat_effect_ephemeral)).performClick()
        assertThat(chosen).containsExactly(EphemeralChoice.Duration(EphemeralDuration.FIFTEEN_SECONDS))
    }

    @Test
    fun `an armed ephemeral keeps its duration bar above the open menu`() {
        val armed = MessageEffects(flags = MessageEffectFlags.EPHEMERAL)
        compose.setContent { Composer(effects = armed) }
        compose.onNodeWithTag(EPHEMERAL_RAIL_TAG).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).performClick()
        compose.onNodeWithTag(EPHEMERAL_RAIL_TAG).assertIsDisplayed()
    }

    @Test
    fun `while editing the check saves the changes and the wand steps aside`() {
        var saved = 0
        compose.setContent { Composer(isEditing = true, draft = "Nouveau texte", onSend = { saved += 1 }) }
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.composer_save_edit)).performClick()
        assertThat(saved).isEqualTo(1)
    }

    @Test
    fun `the mention door writes the at sign into the draft`() {
        val drafts = mutableListOf<String>()
        compose.setContent { Composer(offersMentions = true, onDraftChange = { drafts += it }) }
        compose.onNodeWithContentDescription(string(R.string.composer_mention_door)).performClick()
        assertThat(drafts.last()).isEqualTo("@")
    }

    @Test
    fun `a host that does not serve mentions shows no mention door`() {
        compose.setContent { Composer(offersMentions = false) }
        compose.onNodeWithContentDescription(string(R.string.composer_mention_door)).assertDoesNotExist()
    }

    @Test
    fun `the emoji door opens the rail, whose emoji lands in the draft`() {
        val drafts = mutableListOf<String>()
        compose.setContent { Composer(onDraftChange = { drafts += it }) }
        compose.onNodeWithTag(COMPOSER_EMOJI_RAIL_TAG).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.composer_emoji_door)).performClick()
        compose.onNodeWithTag(COMPOSER_EMOJI_RAIL_TAG).assertIsDisplayed()
        compose.onNodeWithText("👍").performClick()
        assertThat(drafts.last()).isEqualTo("👍")
    }

    @Test
    fun `the camera door keeps a 44 dp target like iOS`() {
        compose.setContent { Composer() }
        listOf(R.string.composer_attach_camera).forEach { door ->
            compose.onNodeWithContentDescription(string(door))
                .assertWidthIsAtLeast(44.dp)
                .assertHeightIsAtLeast(44.dp)
        }
    }

    @Test
    fun `the edit banner sits above the reply banner like iOS`() {
        compose.setContent {
            Composer(isEditing = true, replyBanner = ComposerReplyBanner(ReplyBannerAuthor.Me, "Citation", ReplyBannerKind.Text))
        }
        val edit = compose.onNodeWithContentDescription(string(R.string.chat_cancel_edit)).getBoundsInRoot()
        val reply = compose.onNodeWithContentDescription(string(R.string.chat_cancel_reply)).getBoundsInRoot()
        assertThat(edit.top.value).isLessThan(reply.top.value)
    }
}
