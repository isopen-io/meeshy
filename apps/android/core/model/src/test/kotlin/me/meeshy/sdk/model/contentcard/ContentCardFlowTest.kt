package me.meeshy.sdk.model.contentcard

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.PostType
import org.junit.Test

/**
 * Toucher la carte ouvre le FLUX, jamais le détail (#21338, iOS `ContentCardFlow`) ; le Feed place le post visé en tête
 * quand il n'y est pas, sans le doubler ni déplacer les autres (iOS `FeedFocus.placing`).
 */
class ContentCardFlowTest {

    private val id = "66f0c0ffee0000000000c0de"

    @Test
    fun `each kind opens its own flow`() {
        assertThat(ContentCardFlow.destination(PostType.POST, id, authorId = "a")).isEqualTo(ContentCardFlow.Feed(id))
        assertThat(ContentCardFlow.destination(PostType.REEL, id, authorId = "a")).isEqualTo(ContentCardFlow.Reels(id))
        assertThat(ContentCardFlow.destination(PostType.STORY, id, authorId = "a")).isEqualTo(ContentCardFlow.Stories("a", id))
        assertThat(ContentCardFlow.destination(PostType.STATUS, id, authorId = "a")).isEqualTo(ContentCardFlow.Mood(id))
    }

    @Test
    fun `a story whose author is not served still opens the stories reader on itself, like iOS`() {
        assertThat(ContentCardFlow.destination(PostType.STORY, id, authorId = null)).isEqualTo(ContentCardFlow.Stories(null, id))
        assertThat(ContentCardFlow.destination(PostType.STORY, id, authorId = " ")).isEqualTo(ContentCardFlow.Stories(null, id))
    }

    @Test
    fun `the focused post takes the head when absent`() {
        assertThat(FeedFocus.placing("c", listOf("a", "b")) { it }).containsExactly("c", "a", "b").inOrder()
    }

    @Test
    fun `a focused post already in the feed is neither doubled nor moved`() {
        assertThat(FeedFocus.placing("b", listOf("a", "b")) { it }).containsExactly("a", "b").inOrder()
    }

    @Test
    fun `no focused post leaves the feed as it is`() {
        val posts = listOf("a", "b")
        assertThat(FeedFocus.placing(null, posts) { it }).isSameInstanceAs(posts)
    }
}
