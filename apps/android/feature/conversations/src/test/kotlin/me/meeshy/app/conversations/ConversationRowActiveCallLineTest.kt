package me.meeshy.app.conversations

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import me.meeshy.sdk.model.ApiConversation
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

/** #24314 — la rangée montée dit l'appel en cours à la place du dernier message, et le retire à sa fin locale. */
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
        activeCall = ConversationActiveCall("call-1", "audio", 3, "2026-09-23T09:58:00.000Z"),
    )

    private fun show(identity: ActiveCallIdentity = ActiveCallIdentity.NONE, typing: String? = null) {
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
                            draft = null,
                            typingDisplayName = typing,
                            categories = emptyList(),
                            previewMessages = null,
                            isLocked = false,
                            nowMillis = 1_800_000_000_000L,
                            callInProgress = true,
                        ),
                        actions = ConversationRowActions(),
                    )
                }
            }
        }
    }

    private fun line() = compose.onNodeWithText("In an audio call 3 👥", useUnmergedTree = true)

    @Test
    fun `the row says the call in progress with its count`() {
        show()

        line().assertExists()
    }

    @Test
    fun `the line leaves with the local end of the call`() {
        show(ActiveCallIdentity(callId = "call-1", conversationId = "c1", phase = OngoingCallPhase.Ended))

        line().assertDoesNotExist()
    }

    @Test
    fun `a typing peer keeps the second line, as on iOS`() {
        show(typing = "Ali")

        line().assertDoesNotExist()
    }
}
