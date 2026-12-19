package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class MessageReactionRowsMineTest {

    private fun message(
        rows: List<ReactionRow>? = null,
        mine: List<String>? = null,
        summary: Map<String, Int>? = null,
    ) = ApiMessage(
        id = "m1",
        conversationId = "c1",
        reactionRows = rows,
        currentUserReactions = mine,
        reactionSummary = summary,
    )

    private fun row(participantId: String?, emoji: String) =
        ReactionRow(id = "r-$participantId-$emoji", messageId = "m1", participantId = participantId, emoji = emoji)

    @Test
    fun `a reaction recorded from my other device is mine`() {
        val held = message(rows = listOf(row("me", "❤️"), row("peer", "👍")), summary = mapOf("❤️" to 1, "👍" to 1))

        assertThat(MessageReactionRows.mine(held, currentUserId = "me")).containsExactly("❤️")
    }

    @Test
    fun `without kept rows the served marks are mine`() {
        val served = message(mine = listOf("😂"), summary = mapOf("😂" to 2))

        assertThat(MessageReactionRows.mine(served, currentUserId = "me")).containsExactly("😂")
    }

    @Test
    fun `nobody signed in owns nothing`() {
        val held = message(rows = listOf(row("me", "❤️")), mine = listOf("❤️"), summary = mapOf("❤️" to 1))

        assertThat(MessageReactionRows.mine(held, currentUserId = null)).isEmpty()
    }

    @Test
    fun `a peer's reaction is never mine`() {
        val held = message(rows = listOf(row("peer", "❤️")), summary = mapOf("❤️" to 1))

        assertThat(MessageReactionRows.mine(held, currentUserId = "me")).isEmpty()
    }
}
