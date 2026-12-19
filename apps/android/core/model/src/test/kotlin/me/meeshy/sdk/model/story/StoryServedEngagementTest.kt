package me.meeshy.sdk.model.story

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.StoryItem
import org.junit.Test

/**
 * Une story ouverte depuis ce qu'on a en main (le plateau en cache) se complète par ce que la passerelle sert pour ELLE
 * (#22630) : ses j'aime, MES j'aime, ses vues, ses republications. Un champ que la réponse ne porte pas garde la valeur
 * en main — jamais un zéro fabriqué par une réponse partielle.
 */
class StoryServedEngagementTest {

    private val cached = StoryItem(
        id = "s1",
        reactionCount = 2,
        commentCount = 1,
        viewCount = 10,
        repostCount = 0,
        currentUserReactions = null,
    )

    @Test
    fun `the served counts and my reactions replace the stale ones`() {
        val served = ApiPost(
            id = "s1",
            reactionSummary = mapOf("❤️" to 3, "😂" to 1),
            currentUserReactions = listOf("❤️"),
            viewCount = 14,
            repostCount = 2,
            commentCount = 4,
        )

        val refreshed = StoryServedEngagement.refreshed(cached, served)

        assertThat(refreshed.reactionCount).isEqualTo(4)
        assertThat(refreshed.currentUserReactions).containsExactly("❤️")
        assertThat(refreshed.currentUserHasReacted).isTrue()
        assertThat(refreshed.viewCount).isEqualTo(14)
        assertThat(refreshed.repostCount).isEqualTo(2)
        assertThat(refreshed.commentCount).isEqualTo(4)
    }

    @Test
    fun `my bookmark and the bookmark count come back with the served story (#22636)`() {
        val refreshed = StoryServedEngagement.refreshed(
            cached.copy(isBookmarkedByMe = false, bookmarkCount = 1),
            ApiPost(id = "s1", isBookmarkedByMe = true, bookmarkCount = 5),
        )

        assertThat(refreshed.isBookmarkedByMe).isTrue()
        assertThat(refreshed.bookmarkCount).isEqualTo(5)
    }

    @Test
    fun `an answer silent on bookmarks keeps the ones in hand`() {
        val refreshed = StoryServedEngagement.refreshed(cached.copy(isBookmarkedByMe = true, bookmarkCount = 3), ApiPost(id = "s1"))

        assertThat(refreshed.isBookmarkedByMe).isTrue()
        assertThat(refreshed.bookmarkCount).isEqualTo(3)
    }

    @Test
    fun `a partial answer keeps what is in hand instead of zeroing it`() {
        val refreshed = StoryServedEngagement.refreshed(cached.copy(currentUserReactions = listOf("❤️")), ApiPost(id = "s1"))

        assertThat(refreshed.reactionCount).isEqualTo(2)
        assertThat(refreshed.currentUserReactions).containsExactly("❤️")
        assertThat(refreshed.viewCount).isEqualTo(10)
        assertThat(refreshed.commentCount).isEqualTo(1)
    }

    @Test
    fun `an answer served empty says I no longer like it`() {
        val refreshed = StoryServedEngagement.refreshed(
            cached.copy(currentUserReactions = listOf("❤️")),
            ApiPost(id = "s1", reactionSummary = emptyMap(), currentUserReactions = emptyList()),
        )

        assertThat(refreshed.reactionCount).isEqualTo(0)
        assertThat(refreshed.currentUserHasReacted).isFalse()
    }

    @Test
    fun `an answer for another story changes nothing`() {
        val refreshed = StoryServedEngagement.refreshed(cached, ApiPost(id = "other", reactionSummary = mapOf("❤️" to 9)))

        assertThat(refreshed).isEqualTo(cached)
    }
}
