package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class CommentQuickReactionsTest {

    @Test
    fun `les quatre reactions d'un commentaire sont celles d'iOS, coeur en tete`() {
        assertThat(CommentQuickReactions.ALL).containsExactly("❤️", "\uD83E\uDD23", "\uD83D\uDC4D", "\uD83D\uDE10").inOrder()
        assertThat(CommentQuickReactions.ALL.first()).isEqualTo(STORY_COMMENT_HEART)
    }

    @Test
    fun `chaque emoji se dessine par son glyphe, jamais par l'emoji`() {
        assertThat(CommentQuickReactions.glyphOf("❤️")).isEqualTo(CommentReactionGlyph.HEART)
        assertThat(CommentQuickReactions.glyphOf("\uD83E\uDD23")).isEqualTo(CommentReactionGlyph.LAUGH)
        assertThat(CommentQuickReactions.glyphOf("\uD83D\uDC4D")).isEqualTo(CommentReactionGlyph.THUMB_UP)
        assertThat(CommentQuickReactions.glyphOf("\uD83D\uDC4E")).isEqualTo(CommentReactionGlyph.THUMB_DOWN)
    }

    @Test
    fun `le pouce baisse n'est plus offert mais garde son glyphe`() {
        assertThat(CommentQuickReactions.glyphOf("\uD83D\uDE10")).isEqualTo(CommentReactionGlyph.MEH)
        assertThat(CommentQuickReactions.ALL).doesNotContain(CommentReactionGlyph.THUMB_DOWN.emoji)
    }

    @Test
    fun `le coeur sans selecteur de variante reste le coeur`() {
        assertThat(CommentQuickReactions.glyphOf("\u2764")).isEqualTo(CommentReactionGlyph.HEART)
    }

    @Test
    fun `un emoji hors des quatre n'a pas de glyphe`() {
        assertThat(CommentQuickReactions.glyphOf("\uD83D\uDD25")).isNull()
        assertThat(CommentQuickReactions.glyphOf("")).isNull()
    }

    @Test
    fun `le glyphe rend l'emoji qui voyage`() {
        assertThat(CommentReactionGlyph.offered.map { it.emoji }).containsExactlyElementsIn(CommentQuickReactions.ALL).inOrder()
    }
}
