package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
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
import me.meeshy.ui.icons.MeeshyIcons
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Non-regression of the composer's doors after the glass-plate rewrite. */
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
        canMinimize: Boolean = true,
        foldable: Boolean = false,
        startsMinimized: Boolean = false,
        onMinimizedChange: (Boolean) -> Unit = {},
        isEditing: Boolean = false,
        replyBanner: ComposerReplyBanner? = null,
    ) {
        MeeshyTheme(darkTheme = false) {
            ChatComposer(
                draft = draft, draftRevision = 0, canSend = draft.isNotBlank(), isEditing = isEditing,
                affordances = affordances, slowMode = slowMode, replyBanner = replyBanner,
                clipboardContent = null, languageCode = "fr", accentColor = Color.Blue,
                onDraftChange = {}, onPickLanguage = {}, onSend = onSend, onCancelEdit = {},
                onCancelReply = {}, onRemoveClipboard = {}, onPickFile = { _, _, _ -> }, canMinimize = canMinimize,
                foldable = foldable, startsMinimized = startsMinimized, onMinimizedChange = onMinimizedChange,
                editingOriginalText = if (isEditing) "Ancien texte" else null,
            )
        }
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
    fun `the conversation chevron folds the bar into a bubble that unfolds it back`() {
        compose.setContent { Composer(foldable = true) }
        compose.onNodeWithContentDescription(string(R.string.composer_unfold)).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.composer_fold)).performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription(string(R.string.composer_unfold)).assertIsDisplayed()
        compose.onNode(hasSetTextAction()).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.composer_unfold)).performClick()
        compose.waitForIdle()
        compose.onNode(hasSetTextAction()).assertIsDisplayed()
        compose.onNodeWithContentDescription(string(R.string.composer_fold)).assertIsDisplayed()
    }

    @Test
    fun `without the fold the toolbar offers no chevron`() {
        compose.setContent { Composer(foldable = false) }
        compose.onNodeWithContentDescription(string(R.string.composer_fold)).assertDoesNotExist()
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
        compose.onNodeWithContentDescription(string(R.string.composer_fold)).performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription(string(R.string.composer_unfold)).performClick()
        compose.waitForIdle()
        assertThat(reported.last()).isFalse()
        assertThat(reported).contains(true)
    }

    @Test
    fun `the photo library and camera doors keep a 44 dp target like iOS`() {
        compose.setContent { Composer() }
        listOf(R.string.composer_attach_photo, R.string.composer_attach_camera).forEach { door ->
            compose.onNodeWithContentDescription(string(door))
                .assertWidthIsAtLeast(44.dp)
                .assertHeightIsAtLeast(44.dp)
        }
    }

    @Test
    fun `the sticker door wears the stacked cards, never the emoji face`() {
        assertThat(AttachmentTileKind.Sticker.icon()).isEqualTo(MeeshyIcons.Sticker)
        assertThat(AttachmentTileKind.Sticker.icon()).isNotEqualTo(AttachmentTileKind.Emoji.icon())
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
