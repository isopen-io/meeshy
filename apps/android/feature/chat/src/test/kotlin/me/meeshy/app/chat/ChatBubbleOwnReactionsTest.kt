package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.chat.LocallyHiddenMessages
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.ReactionRow
import org.junit.Test

/**
 * #24346 — the chip lights for EVERY reaction of mine the message carries: one put from my other device (its echo is
 * kept as a row under my id, in clear as in an end-to-end conversation) or before the conversation was reopened.
 */
class ChatBubbleOwnReactionsTest {

    private val me = MeeshyUser(id = "me", username = "me")

    private fun heartFromMyOtherDevice() = LocalMessage(
        message = ApiMessage(
            id = "m1",
            conversationId = "c1",
            senderId = "them",
            content = "le correctif tient",
            reactionSummary = mapOf("❤️" to 1),
            reactionRows = listOf(ReactionRow(id = "r1", messageId = "m1", participantId = "me", emoji = "❤️")),
        ),
    )

    private fun project(local: LocalMessage, own: Map<String, Set<String>>) =
        CacheResult.Fresh(listOf(local), ageMillis = 0).projectBubbles(
            currentUser = me,
            ownReactions = own,
            showingOriginal = emptySet(),
            mediaBaseUrl = "https://media.example",
            recipientCount = 1,
            hidden = LocallyHiddenMessages(),
            starredIds = emptySet(),
            activeLanguageOverride = emptyMap(),
            showReadReceipts = true,
            isOffline = false,
            bubbleMemo = BubbleMemoCache(),
        )!!.single().reactions.single()

    @Test
    fun `a reaction put from my other device lights the chip as mine`() {
        assertThat(project(heartFromMyOtherDevice(), own = emptyMap()).includesMe).isTrue()
    }

    @Test
    fun `what this screen did to the message keeps the last word`() {
        assertThat(project(heartFromMyOtherDevice(), own = mapOf("m1" to emptySet())).includesMe).isFalse()
    }
}
