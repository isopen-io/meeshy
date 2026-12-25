package me.meeshy.sdk.post

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.RenderedKeepWork
import me.meeshy.sdk.model.StoryEffects
import org.junit.Test

/** #22821 — la permission d'un rendu se relit au serveur : retirée ou sans réponse, rien ne se garde. */
class RenderedKeepPermitsTest {
    private val work = RenderedKeepWork.Publication(postId = "p", workId = "p")

    private suspend fun allows(served: ApiPost?): Boolean {
        val asked = mutableListOf<String>()
        return RenderedKeepPermits(PublicationRereading { asked += it; served }).allows(work).also { assertThat(asked).containsExactly("p") }
    }

    @Test
    fun `only what the server says now allows the keep`() = runTest {
        val post = ApiPost(id = "p", storyEffects = StoryEffects(), allowKeeping = true)
        assertThat(allows(post)).isTrue()
        assertThat(allows(post.copy(allowKeeping = false))).isFalse()
        assertThat(allows(null)).isFalse()
    }
}
