package me.meeshy.sdk.model.story

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.StoryItem
import org.junit.Test

/**
 * Le marque-page du lecteur de stories (#22636) : l'état servi d'abord, l'intention du lecteur par-dessus — le compte
 * se recalcule toujours depuis le servi, jamais par une arithmétique qui s'accumulerait — et l'écho absolu de la
 * passerelle (`post:bookmarked`) remplace l'un et l'autre.
 */
class StoryBookmarksTest {

    private val served = StoryItem(id = "s1", isBookmarkedByMe = false, bookmarkCount = 3)

    @Test
    fun `nothing touched shows what was served`() {
        assertThat(StoryBookmarks().stateOf(served)).isEqualTo(StoryBookmarkState(isBookmarked = false, count = 3))
        assertThat(StoryBookmarks().stateOf(StoryItem(id = "s2"))).isEqualTo(StoryBookmarkState(isBookmarked = false, count = 0))
    }

    @Test
    fun `a tap marks the story and counts me in`() {
        val book = StoryBookmarks().toggled(served)

        assertThat(book.stateOf(served)).isEqualTo(StoryBookmarkState(isBookmarked = true, count = 4))
        assertThat(book.intentFor("s1")).isTrue()
    }

    @Test
    fun `a second tap comes back to the served state`() {
        val book = StoryBookmarks().toggled(served).let { it.toggled(served) }

        assertThat(book.stateOf(served)).isEqualTo(StoryBookmarkState(isBookmarked = false, count = 3))
        assertThat(book.intentFor("s1")).isFalse()
    }

    @Test
    fun `a revalidation that already counts my mark does not count it twice`() {
        val book = StoryBookmarks().toggled(served)

        assertThat(book.stateOf(served.copy(isBookmarkedByMe = true, bookmarkCount = 4)))
            .isEqualTo(StoryBookmarkState(isBookmarked = true, count = 4))
    }

    @Test
    fun `taking back a mark never goes below zero`() {
        val marked = StoryItem(id = "s1", isBookmarkedByMe = true, bookmarkCount = 0)

        assertThat(StoryBookmarks().toggled(marked).stateOf(marked)).isEqualTo(StoryBookmarkState(isBookmarked = false, count = 0))
    }

    @Test
    fun `the gateway's absolute echo replaces the intention and the served values`() {
        val book = StoryBookmarks().toggled(served).echoed(postId = "s1", bookmarked = false, count = 8)

        assertThat(book.stateOf(served)).isEqualTo(StoryBookmarkState(isBookmarked = false, count = 8))
        assertThat(book.intentFor("s1")).isNull()
    }

    @Test
    fun `an echo for a story is negative-proof`() {
        assertThat(StoryBookmarks().echoed(postId = "s1", bookmarked = true, count = -2).stateOf(served))
            .isEqualTo(StoryBookmarkState(isBookmarked = true, count = 0))
    }

    @Test
    fun `each story keeps its own intention`() {
        val other = StoryItem(id = "s2", isBookmarkedByMe = false, bookmarkCount = 5)
        val book = StoryBookmarks().toggled(served)

        assertThat(book.stateOf(other)).isEqualTo(StoryBookmarkState(isBookmarked = false, count = 5))
    }

    @Test
    fun `a tap after an echo starts from the echoed state`() {
        val book = StoryBookmarks().echoed(postId = "s1", bookmarked = true, count = 8).toggled(served)

        assertThat(book.stateOf(served)).isEqualTo(StoryBookmarkState(isBookmarked = false, count = 7))
    }
}
