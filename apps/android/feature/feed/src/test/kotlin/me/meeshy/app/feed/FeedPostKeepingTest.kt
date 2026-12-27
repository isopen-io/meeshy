package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.StoryEffects
import me.meeshy.sdk.model.StoryTextObject
import org.junit.Test

/** #22821 — le menu ⋯ du fil porte l'état servi ; la coche reste fermée tant que le Kernel ne garde que le lien (#26059). */
class FeedPostKeepingTest {
    private val mine = ApiPost(
        id = "p", type = "POST", author = ApiAuthor(id = "me"), allowKeeping = true,
        storyEffects = StoryEffects(textObjects = listOf(StoryTextObject(id = "t", text = "Bonjour"))),
    )

    @Test
    fun `the served state is told, and the check offered to nobody`() {
        val keeping = FeedPostKeeping.of(mine, viewerId = "me")
        assertThat(keeping.postId).isEqualTo("p")
        assertThat(keeping.allowed).isTrue()
        assertThat(keeping.offersPermission).isFalse()
        assertThat(FeedPostKeeping.of(mine.copy(allowKeeping = false), viewerId = "other").allowed).isFalse()
    }
}
