package me.meeshy.sdk.post

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import java.io.IOException
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.RenderedKeepWork
import me.meeshy.sdk.model.StoryEffects
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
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

    /** Une coupure ne vaut pas un refus : la garde doit pouvoir se réessayer (#22821). */
    @Test
    fun `a publication the network hides says nothing of its permission`() = runTest {
        val hidden = RenderedKeepPermits(PublicationRereading { throw IOException("coupure") })

        assertThat(runCatching { hidden.allows(work) }.exceptionOrNull()).isInstanceOf(IOException::class.java)
    }

    @Test
    fun `only an answer of the gateway withdraws a publication, a cut network throws`() = runTest {
        suspend fun reread(status: Int?): Result<ApiPost?> {
            val posts = mockk<PostRepository> {
                coEvery { getPost("p") } returns NetworkResult.Failure(ApiError(message = "non", httpStatus = status))
            }
            return runCatching { PostRereading(posts).reread("p") }
        }

        for (gone in listOf(403, 404, 410)) assertThat(reread(gone)).isEqualTo(Result.success(null))
        for (unknown in listOf(null, 401, 429, 500, 503)) assertThat(reread(unknown).exceptionOrNull()).isInstanceOf(IOException::class.java)
    }
}
