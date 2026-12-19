package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * **Un geste encore dans la file d'envoi l'emporte sur une relecture qui ne le connaît pas** (#22630) : un j'aime posé
 * hors ligne depuis une carte, puis la story ou le réel ouvert, ne s'éteint pas parce que la passerelle relue ne l'a pas
 * encore reçu. Compteur, mes réactions et favori suivent le geste, une unité, jamais sous zéro.
 */
class PendingPostGesturesTest {

    private val served = ApiPost(
        id = "p1",
        likeCount = 3,
        reactionSummary = mapOf("❤️" to 2, "😂" to 1),
        currentUserReactions = emptyList(),
        isLikedByMe = false,
        bookmarkCount = 0,
        isBookmarkedByMe = false,
    )

    @Test
    fun `a heart reaction still queued for a story is a pending like (#22635)`() {
        val gestures = PendingPostGestures.None.withQueuedStoryReactions(listOf("❤️"))

        assertThat(gestures).isEqualTo(PendingPostGestures(liked = true))
        assertThat(gestures.overlaid(served).isLikedByMe).isTrue()
    }

    @Test
    fun `a queued story reaction other than the heart is not a like`() {
        assertThat(PendingPostGestures.None.withQueuedStoryReactions(listOf("😂"))).isEqualTo(PendingPostGestures.None)
    }

    @Test
    fun `an explicit like or unlike in the queue outranks a queued story heart`() {
        val unliked = PendingPostGestures(liked = false, bookmarked = true)

        assertThat(unliked.withQueuedStoryReactions(listOf("❤️"))).isEqualTo(unliked)
    }

    @Test
    fun `nothing pending leaves the served post as it is`() {
        assertThat(PendingPostGestures.None.overlaid(served)).isEqualTo(served)
    }

    @Test
    fun `a pending like lights my heart and counts once more`() {
        val seen = PendingPostGestures(liked = true).overlaid(served)

        assertThat(seen.isLikedByMe).isTrue()
        assertThat(seen.likeCount).isEqualTo(4)
        assertThat(seen.currentUserReactions).containsExactly("❤️")
        assertThat(seen.reactionSummary).containsExactly("❤️", 3, "😂", 1)
    }

    @Test
    fun `a pending like the server already counted changes nothing`() {
        val alreadyLiked = served.copy(isLikedByMe = true, currentUserReactions = listOf("❤️"))

        assertThat(PendingPostGestures(liked = true).overlaid(alreadyLiked)).isEqualTo(alreadyLiked)
    }

    @Test
    fun `a pending unlike takes my heart back, never below zero`() {
        val liked = served.copy(likeCount = 0, isLikedByMe = true, currentUserReactions = listOf("❤️"), reactionSummary = mapOf("❤️" to 1))

        val seen = PendingPostGestures(liked = false).overlaid(liked)

        assertThat(seen.isLikedByMe).isFalse()
        assertThat(seen.likeCount).isEqualTo(0)
        assertThat(seen.currentUserReactions).isEmpty()
        assertThat(seen.reactionSummary).isEmpty()
    }

    @Test
    fun `a pending bookmark marks the post and counts it`() {
        val seen = PendingPostGestures(bookmarked = true).overlaid(served)

        assertThat(seen.isBookmarkedByMe).isTrue()
        assertThat(seen.bookmarkCount).isEqualTo(1)
    }
}
