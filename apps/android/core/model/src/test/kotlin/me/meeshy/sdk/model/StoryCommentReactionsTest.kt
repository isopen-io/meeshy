package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class StoryCommentReactionsTest {

    private val laugh = "\uD83E\uDD23"
    private val up = "\uD83D\uDC4D"
    private val down = "\uD83D\uDC4E"

    private fun wire(summary: Map<String, Int>? = null, likes: Int? = null, mine: List<String>? = null) =
        ApiPostComment(id = "c", content = "x", reactionSummary = summary, likeCount = likes, currentUserReactions = mine)
            .toStoryComment(StoryPrefs())

    @Test
    fun `le resume servi donne le compte de chaque emoji et les miennes`() {
        val row = wire(summary = mapOf("❤️" to 2, laugh to 3), likes = 5, mine = listOf(laugh))
        assertThat(row.reactionCount("❤️")).isEqualTo(2)
        assertThat(row.reactionCount(laugh)).isEqualTo(3)
        assertThat(row.reactionCount(up)).isEqualTo(0)
        assertThat(row.myReactions).containsExactly(laugh)
        assertThat(row.likedByMe).isFalse()
    }

    @Test
    fun `sans resume servi le total se lit en coeurs, comme avant`() {
        val row = wire(likes = 4, mine = listOf("❤️"))
        assertThat(row.reactionCount("❤️")).isEqualTo(4)
        assertThat(row.reactionCount(laugh)).isEqualTo(0)
        assertThat(row.likedByMe).isTrue()
    }

    @Test
    fun `la rangee dessine les quatre reactions dans l'ordre, la mienne et celle en vol marquees`() {
        val row = wire(summary = mapOf(up to 1), mine = listOf(up))
        val tally = row.reactionTally(inFlight = setOf(StoryCommentReactionMark("c", laugh), StoryCommentReactionMark("autre", up)))
        assertThat(tally.map { it.emoji }).containsExactlyElementsIn(CommentQuickReactions.ALL).inOrder()
        assertThat(tally.map { it.glyph }).containsExactlyElementsIn(CommentReactionGlyph.offered).inOrder()
        val thumb = tally.single { it.emoji == up }
        assertThat(thumb.count).isEqualTo(1)
        assertThat(thumb.isMine).isTrue()
        assertThat(thumb.isInFlight).isFalse()
        assertThat(tally.single { it.emoji == laugh }.isInFlight).isTrue()
    }

    @Test
    fun `un pouce baisse deja pose reste au bout de la rangee, sans devenir bof`() {
        val tally = wire(summary = mapOf(down to 2)).reactionTally(inFlight = emptySet())
        assertThat(tally.map { it.emoji }).containsExactlyElementsIn(CommentQuickReactions.ALL + down).inOrder()
        assertThat(tally.map { it.count }).containsExactly(0, 0, 0, 0, 2).inOrder()
    }

    @Test
    fun `retirer le dernier pouce baisse le fait quitter la rangee`() {
        val row = wire(summary = mapOf(down to 1), mine = listOf(down))
        assertThat(row.reactionTally(inFlight = emptySet()).last().isMine).isTrue()
        val emptied = row.flippingReaction(down).reactionTally(inFlight = emptySet())
        assertThat(emptied.map { it.emoji }).containsExactlyElementsIn(CommentQuickReactions.ALL).inOrder()
    }
}
