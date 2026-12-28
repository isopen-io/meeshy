package me.meeshy.app.conversations

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ConversationDraft
import me.meeshy.sdk.model.call.ActiveCallIdentity
import me.meeshy.sdk.model.ongoing.OngoingCallPhase
import me.meeshy.sdk.model.preview.ConversationActiveCall
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.call.LocalActiveCallIdentity
import me.meeshy.ui.component.StoryRingState
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * #24314 — la rangée montée dit l'appel en cours à la place du dernier message, et la pastille « Joindre » /
 * « Dedans » se pose au bord droit de CETTE ligne (iOS `ConversationPreviewLine`) : la pastille de non-lus
 * reste sur la ligne du titre.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ConversationRowActiveCallLineTest {

    @get:Rule
    val compose = createComposeRule()

    private val conversation = ApiConversation(
        id = "c1",
        type = "group",
        title = "Team",
        unreadCount = 250,
        activeCall = ConversationActiveCall("call-1", "audio", 3, "2026-09-23T09:58:00.000Z"),
    )

    private fun show(
        identity: ActiveCallIdentity = ActiveCallIdentity.NONE,
        typing: String? = null,
        draft: ConversationDraft? = null,
    ) {
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true, LocalActiveCallIdentity provides identity) {
                MeeshyTheme {
                    ConversationRowContainer(
                        model = ConversationRowModel(
                            conversation = conversation,
                            currentUserId = "me",
                            currentUserPrefs = null,
                            peerUserId = null,
                            storyRing = StoryRingState.None,
                            moodEmoji = null,
                            draft = draft,
                            typingDisplayName = typing,
                            categories = emptyList(),
                            previewMessages = null,
                            isLocked = false,
                            nowMillis = 1_800_000_000_000L,
                        ),
                        actions = ConversationRowActions(),
                    )
                }
            }
        }
    }

    private fun line() = compose.onNodeWithText("In an audio call 3 👥", useUnmergedTree = true)

    private fun chip() = compose.onNodeWithText("Join", useUnmergedTree = true)

    @Test
    fun `the row says the call in progress with its count`() {
        show()

        line().assertExists()
    }

    @Test
    fun `the Join chip sits at the right of the call line, and the unread badge stays on the title line`() {
        show()

        val text = line().getUnclippedBoundsInRoot()
        val join = chip().getUnclippedBoundsInRoot()
        val badge = compose.onNodeWithText("99+", useUnmergedTree = true).getUnclippedBoundsInRoot()
        val joinMiddle = (join.top + join.bottom) / 2

        assertThat(join.left.value).isAtLeast(text.right.value)
        assertThat(joinMiddle.value).isAtLeast(text.top.value)
        assertThat(joinMiddle.value).isAtMost(text.bottom.value)
        assertThat(badge.bottom.value).isAtMost(text.top.value)
    }

    @Test
    fun `the local end of the call keeps the line, as on iOS, and only the chip leaves`() {
        show(ActiveCallIdentity(callId = "call-1", conversationId = "c1", phase = OngoingCallPhase.Ended))

        line().assertExists()
        chip().assertDoesNotExist()
    }

    @Test
    fun `a typing peer keeps the second line, and the chip leaves with the call line, as on iOS`() {
        show(typing = "Ali")

        line().assertDoesNotExist()
        chip().assertDoesNotExist()
    }

    @Test
    fun `a draft keeps the second line, and the chip leaves with the call line, as on iOS`() {
        show(draft = ConversationDraft(conversationId = "c1", text = "à suivre"))

        line().assertDoesNotExist()
        chip().assertDoesNotExist()
    }
}
