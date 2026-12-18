package me.meeshy.sdk.post

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import java.io.IOException
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.PostApi
import me.meeshy.sdk.net.api.TranslationApi
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxRepository
import org.junit.Test

/**
 * Un lecteur ouvert depuis le cache relit son contenu par id (#22630). Tant qu'un j'aime ou un marque-page de ce post
 * attend dans la file d'envoi, l'état LOCAL gagne : la relecture ne réécrit ni le compte ni « mon » geste.
 */
class PostRepositoryRevalidatedPostTest {

    private val api: PostApi = mockk(relaxed = true)
    private val outbox: OutboxRepository = mockk(relaxed = true)

    private fun repo(
        served: ApiPost,
        liked: Set<String> = emptySet(),
        unliked: Set<String> = emptySet(),
        bookmarked: Set<String> = emptySet(),
        unbookmarked: Set<String> = emptySet(),
        storyReactionPayloads: List<String> = emptyList(),
    ): PostRepository {
        coEvery { api.getPost(served.id) } returns ApiResponse(success = true, data = served)
        coEvery { outbox.pendingTargets(OutboxKind.LIKE_POST) } returns liked
        coEvery { outbox.pendingTargets(OutboxKind.UNLIKE_POST) } returns unliked
        coEvery { outbox.pendingTargets(OutboxKind.BOOKMARK_POST) } returns bookmarked
        coEvery { outbox.pendingTargets(OutboxKind.UNBOOKMARK_POST) } returns unbookmarked
        coEvery { outbox.unsentPayloads(OutboxKind.REACT_STORY, served.id) } returns storyReactionPayloads
        return PostRepository(api, mockk<TranslationApi>(relaxed = true), outbox)
    }

    private fun served(result: NetworkResult<ApiPost>): ApiPost = (result as NetworkResult.Success).data

    @Test
    fun `without a pending gesture the served post comes back as served`() = runTest {
        val post = ApiPost(id = "p1", likeCount = 7, isLikedByMe = false, bookmarkCount = 2, isBookmarkedByMe = false, viewCount = 40)

        assertThat(served(repo(post).revalidatedPost("p1"))).isEqualTo(post)
    }

    @Test
    fun `a like still queued keeps my like and its count over the served values`() = runTest {
        val post = ApiPost(id = "p1", likeCount = 7, isLikedByMe = false, viewCount = 40)

        val result = served(repo(post, liked = setOf("p1")).revalidatedPost("p1"))

        assertThat(result.isLikedByMe).isTrue()
        assertThat(result.likeCount).isEqualTo(8)
        assertThat(result.viewCount).isEqualTo(40)
    }

    @Test
    fun `an unlike and an unbookmark still queued keep their local state`() = runTest {
        val post = ApiPost(id = "p1", likeCount = 7, isLikedByMe = true, bookmarkCount = 2, isBookmarkedByMe = true)

        val result = served(repo(post, unliked = setOf("p1"), unbookmarked = setOf("p1")).revalidatedPost("p1"))

        assertThat(result.isLikedByMe).isFalse()
        assertThat(result.likeCount).isEqualTo(6)
        assertThat(result.isBookmarkedByMe).isFalse()
        assertThat(result.bookmarkCount).isEqualTo(1)
    }

    @Test
    fun `a story heart reaction still queued keeps my like over the served values (#22635)`() = runTest {
        val story = ApiPost(id = "p1", likeCount = 7, isLikedByMe = false, viewCount = 40)

        val result = served(repo(story, storyReactionPayloads = listOf("{\"emoji\":\"❤️\"}")).revalidatedPost("p1"))

        assertThat(result.isLikedByMe).isTrue()
        assertThat(result.likeCount).isEqualTo(8)
        assertThat(result.viewCount).isEqualTo(40)
    }

    @Test
    fun `an unreadable or non-heart queued story reaction leaves the story as served`() = runTest {
        val story = ApiPost(id = "p1", likeCount = 7, isLikedByMe = false)

        val result = repo(story, storyReactionPayloads = listOf("{\"emoji\":\"😂\"}", "not json")).revalidatedPost("p1")

        assertThat(served(result)).isEqualTo(story)
    }

    @Test
    fun `a gesture queued for another post leaves this one as served`() = runTest {
        val post = ApiPost(id = "p1", likeCount = 7, isLikedByMe = false)

        assertThat(served(repo(post, liked = setOf("p2"), bookmarked = setOf("p2")).revalidatedPost("p1"))).isEqualTo(post)
    }

    @Test
    fun `offline the revalidation fails and returns no post`() = runTest {
        val repository = repo(ApiPost(id = "p1"))
        coEvery { api.getPost("p1") } throws IOException("offline")

        assertThat(repository.revalidatedPost("p1")).isNotInstanceOf(NetworkResult.Success::class.java)
    }
}
