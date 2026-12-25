package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiRepostOf
import me.meeshy.sdk.model.StoryEffects
import me.meeshy.sdk.model.StoryTextObject
import org.junit.Test

/** #22821 — le menu ⋯ du fil : la coche pour l'auteur, le rendu des scènes pour un autre quand l'auteur le permet. */
class FeedPostKeepingTest {
    private val scene = StoryEffects(textObjects = listOf(StoryTextObject(id = "t", text = "Bonjour")))

    @Test
    fun `the author sees the check with the served state`() {
        val mine = ApiPost(id = "p", type = "POST", author = ApiAuthor(id = "me"), storyEffects = scene, allowKeeping = true)
        val keeping = FeedPostKeeping.of(mine, viewerId = "me")
        assertThat(keeping.offersPermission).isTrue()
        assertThat(keeping.allowed).isTrue()
        assertThat(FeedPostKeeping.of(mine, viewerId = "other").offersPermission).isFalse()
    }

    @Test
    fun `another one keeps the scenes only under the permission of the work's author`() {
        val post = ApiPost(id = "p", type = "POST", author = ApiAuthor(id = "a"), storyEffects = scene)
        assertThat(FeedPostKeeping.of(post, viewerId = "me").rendered).isNull()
        assertThat(FeedPostKeeping.of(post.copy(allowKeeping = true), viewerId = "me").rendered?.items).hasSize(1)

        val repost = ApiPost(id = "r", type = "POST", author = ApiAuthor(id = "b"), repostOf = ApiRepostOf(id = "p", type = "POST", author = ApiAuthor(id = "a"), storyEffects = scene))
        assertThat(FeedPostKeeping.of(repost.copy(allowKeeping = true), viewerId = "me").rendered).isNull()
        val allowed = repost.copy(repostOf = repost.repostOf!!.copy(allowKeeping = true))
        assertThat(FeedPostKeeping.of(allowed, viewerId = "me").rendered?.items?.single()?.id).isEqualTo("p")
    }
}
