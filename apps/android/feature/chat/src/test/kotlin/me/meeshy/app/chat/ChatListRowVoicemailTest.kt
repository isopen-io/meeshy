package me.meeshy.app.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import me.meeshy.sdk.link.LinkPreviewCache
import me.meeshy.sdk.link.LinkPreviewFetcher
import me.meeshy.sdk.link.LinkPreviewOutcome
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** La messagerie rangée sous son appel le montre (« Message laissé ») et TalkBack dit de quel appel (#21264). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ChatListRowVoicemailTest {

    @get:Rule
    val compose = createComposeRule()

    private class SilentFetcher : LinkPreviewFetcher {
        override suspend fun fetch(url: String): LinkPreviewOutcome = LinkPreviewOutcome.Empty
    }

    private val voicemail = BubbleContent(
        messageId = "vm",
        text = "",
        isOutgoing = false,
        isTranslated = false,
        originalText = null,
        senderName = null,
        showSenderName = false,
        isEdited = false,
        isDeleted = false,
        createdAtIso = null,
        followedCallId = "c-1",
    )

    private fun show(item: ChatListItem) {
        val store = LinkPreviewStore(CoroutineScope(Job()), SilentFetcher())
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                Column {
                    ChatListRow(
                        item = item,
                        accentColor = MeeshyPalette.Indigo500,
                        mentionDisplayNames = null,
                        highlightTerm = null,
                        replyThreads = ReplyThreads.EMPTY,
                        linkPreviewStore = store,
                        linkPreviewCache = LinkPreviewCache(),
                        actions = ChatMessageRowActions(),
                    )
                }
            }
        }
        compose.waitForIdle()
    }

    @Test
    fun `la messagerie rangee sous son appel porte le libelle et TalkBack nomme l'appel`() {
        show(ChatListItem.Message(voicemail, leftAfterCall = "Missed audio call · 10:00"))

        compose.onNodeWithText("Message left").assertExists()
        compose.onNodeWithContentDescription("Message left after Missed audio call · 10:00").assertExists()
    }

    @Test
    fun `une messagerie restee a son heure ne pretend aucun rattachement`() {
        show(ChatListItem.Message(voicemail))

        compose.onNodeWithText("Message left").assertDoesNotExist()
    }
}
