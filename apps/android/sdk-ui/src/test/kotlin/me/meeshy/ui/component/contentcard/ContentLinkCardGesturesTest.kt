package me.meeshy.ui.component.contentcard

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardAuthor
import me.meeshy.sdk.model.contentcard.ContentCardStats
import org.junit.Test

/**
 * Le j'aime et le favori de la carte, tels que le lecteur les voit (#21165, planche § 7.4) : mon état et son chiffre
 * changent ensemble, un geste fait sur une carte se lit sur toutes les cartes du même post, un refus rend l'état servi
 * sans défaire l'autre geste, et une nouvelle réponse du serveur fait foi.
 */
class ContentLinkCardGesturesTest {

    private fun card(liked: Boolean = false, likes: Int = 4, bookmarked: Boolean = false, bookmarks: Int = 2, id: String = "p1") = ContentCard(
        postId = id,
        type = PostType.POST,
        author = ContentCardAuthor(id = "u1", name = "Béa", avatarUrl = null),
        text = "",
        moodEmoji = null,
        media = null,
        stats = ContentCardStats(views = 9, likes = likes, comments = 0, bookmarks = bookmarks, isBookmarkedByMe = bookmarked, isLikedByMe = liked),
        createdAtIso = null,
    )

    @Test
    fun `without a gesture the card shows what the server served`() {
        val gestures = ContentLinkCardGestures()

        assertThat(gestures.memory.value.shown(card(liked = true, likes = 5)))
            .isEqualTo(ContentLinkCardEngagement(isLiked = true, likes = 5, isBookmarked = false, bookmarks = 2))
    }

    @Test
    fun `a like turns my state and its count together, and every card of the post reads it`() {
        val gestures = ContentLinkCardGestures()

        val next = gestures.toggleLike(card())

        assertThat(next).isEqualTo(ContentLinkCardEngagement(isLiked = true, likes = 5, isBookmarked = false, bookmarks = 2))
        assertThat(gestures.memory.value.shown(card())).isEqualTo(next)
        assertThat(gestures.memory.value.shown(card(id = "p2")).isLiked).isFalse()
    }

    @Test
    fun `undoing a like never goes below zero`() {
        val gestures = ContentLinkCardGestures()

        assertThat(gestures.toggleLike(card(liked = true, likes = 0)).likes).isEqualTo(0)
    }

    @Test
    fun `a refused like returns to the served like and keeps a favorite set since`() {
        val gestures = ContentLinkCardGestures()
        gestures.toggleLike(card())
        gestures.toggleBookmark(card())

        gestures.refuseLike("p1")

        assertThat(gestures.memory.value.shown(card()))
            .isEqualTo(ContentLinkCardEngagement(isLiked = false, likes = 4, isBookmarked = true, bookmarks = 3))
    }

    @Test
    fun `a refused favorite returns to the served favorite and keeps the like`() {
        val gestures = ContentLinkCardGestures()
        gestures.toggleLike(card())
        gestures.toggleBookmark(card())

        gestures.refuseBookmark("p1")

        assertThat(gestures.memory.value.shown(card()))
            .isEqualTo(ContentLinkCardEngagement(isLiked = true, likes = 5, isBookmarked = false, bookmarks = 2))
    }

    @Test
    fun `a newer server answer wins over the gesture`() {
        val gestures = ContentLinkCardGestures()
        gestures.toggleLike(card())

        val answered = card(liked = true, likes = 7)

        assertThat(gestures.memory.value.shown(answered)).isEqualTo(ContentLinkCardEngagement.of(answered))
    }

    @Test
    fun `a refusal on a post never touched changes nothing`() {
        val gestures = ContentLinkCardGestures()

        assertThat(gestures.refuseLike("p9")).isFalse()
        assertThat(gestures.memory.value.shown(card(id = "p9"))).isEqualTo(ContentLinkCardEngagement.of(card(id = "p9")))
    }
}
