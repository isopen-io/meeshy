package me.meeshy.sdk.post

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.Pagination
import me.meeshy.sdk.net.SessionTransitionFlags
import me.meeshy.sdk.net.api.PostApi
import me.meeshy.sdk.outbox.OutboxOwnerSource
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.withAccountTicket
import org.junit.Test

/** #13584 — les écritures locales du fil lisent la ligne COURANTE au moment d'écrire et restent sous le compte du geste. */
class PostFeedWriteRaceTest {

    private class Owner(var id: String?) : OutboxOwnerSource {
        override fun currentOwnerId(): String? = id
    }

    private val owner = Owner("A")
    private val transition = SessionTransitionFlags()
    private val fence = AccountFence(owner, transition)
    private val api: PostApi = mockk(relaxed = true)
    private val repository = PostRepository(api, mockk(relaxed = true), fence = fence)

    private fun page(posts: List<ApiPost>, hasMore: Boolean) =
        ApiResponse(success = true, data = posts, pagination = Pagination(nextCursor = "c", hasMore = hasMore))

    private suspend fun seed(vararg posts: ApiPost) {
        coEvery { api.getFeed(null, any()) } returns page(posts.toList(), hasMore = true)
        repository.refresh()
    }

    @Test
    fun `a like set while the next page loads survives the page`() = runTest {
        seed(ApiPost(id = "p1", content = "a", likeCount = 0))
        val answer = CompletableDeferred<ApiResponse<List<ApiPost>>>()
        coEvery { api.getFeed("c", any()) } coAnswers { answer.await() }
        val loading = async { repository.loadMore() }
        runCurrent()

        repository.toggleLike("p1")
        answer.complete(page(listOf(ApiPost(id = "p2", content = "b")), hasMore = false))
        loading.await()

        assertThat(repository.cachedPost("p1")!!.isLikedByMe).isTrue()
        assertThat(repository.cachedPost("p2")).isNotNull()
    }

    @Test
    fun `a post edit received while the next page loads survives the page`() = runTest {
        seed(ApiPost(id = "p1", content = "avant"))
        val answer = CompletableDeferred<ApiResponse<List<ApiPost>>>()
        coEvery { api.getFeed("c", any()) } coAnswers { answer.await() }
        val loading = async { repository.loadMore() }
        runCurrent()

        repository.applyPostUpdate(ApiPost(id = "p1", content = "après"))
        answer.complete(page(listOf(ApiPost(id = "p2", content = "b")), hasMore = false))
        loading.await()

        assertThat(repository.cachedPost("p1")!!.content).isEqualTo("après")
    }

    /** Relit le fil, joue [during] pendant que la requête est en vol, puis sert [served] : une page composée AVANT [during]. */
    private suspend fun TestScope.readAgain(served: ApiPost, during: suspend () -> Unit) {
        val answer = CompletableDeferred<ApiResponse<List<ApiPost>>>()
        coEvery { api.getFeed(null, any()) } coAnswers { answer.await() }
        val reading = async { repository.refresh() }
        runCurrent()
        during()
        answer.complete(page(listOf(served), hasMore = false))
        reading.await()
    }

    @Test
    fun `a like and a bookmark set while the feed is read again survive the page served before them`() = runTest {
        seed(ApiPost(id = "p1", content = "a", likeCount = 3, bookmarkCount = 1))

        readAgain(served = ApiPost(id = "p1", content = "b", likeCount = 5, bookmarkCount = 1)) {
            repository.toggleLike("p1")
            repository.toggleBookmark("p1")
        }

        assertThat(repository.cachedPost("p1"))
            .isEqualTo(ApiPost(id = "p1", content = "b", likeCount = 6, isLikedByMe = true, bookmarkCount = 2, isBookmarkedByMe = true))
    }

    @Test
    fun `a page that already carries the like set during its reading is not counted twice`() = runTest {
        seed(ApiPost(id = "p1", content = "a", likeCount = 3))

        readAgain(served = ApiPost(id = "p1", content = "a", likeCount = 4, isLikedByMe = true)) { repository.toggleLike("p1") }

        assertThat(repository.cachedPost("p1")!!.isLikedByMe).isTrue()
        assertThat(repository.cachedPost("p1")!!.likeCount).isEqualTo(4)
    }

    @Test
    fun `a gesture taken back while the feed is read again leaves the row as the page serves it`() = runTest {
        seed(ApiPost(id = "p1", content = "a", bookmarkCount = 1))

        readAgain(served = ApiPost(id = "p1", content = "a", bookmarkCount = 4)) {
            repository.toggleBookmark("p1")
            repository.toggleBookmark("p1")
        }

        assertThat(repository.cachedPost("p1")!!.isBookmarkedByMe).isNotEqualTo(true)
        assertThat(repository.cachedPost("p1")!!.bookmarkCount).isEqualTo(4)
    }

    @Test
    fun `a bookmark kept over the page is still taken back when the server refuses it`() = runTest {
        seed(ApiPost(id = "p1", content = "a", bookmarkCount = 1))
        readAgain(served = ApiPost(id = "p1", content = "a", bookmarkCount = 1)) { repository.toggleBookmark("p1") }

        repository.rollbackBookmark("p1", bookmarked = false)

        assertThat(repository.cachedPost("p1")!!.isBookmarkedByMe).isFalse()
        assertThat(repository.cachedPost("p1")!!.bookmarkCount).isEqualTo(1)
    }

    @Test
    fun `a post published by A never enters the first feed B is reading`() = runTest {
        seed(ApiPost(id = "p1", content = "a"))
        val ticketOfA = fence.ticket()
        owner.id = null
        transition.bumpGeneration()
        fence.close { repository.clear() }
        owner.id = "B"
        transition.bumpGeneration()

        readAgain(served = ApiPost(id = "b1", content = "de B")) {
            withAccountTicket(ticketOfA) { repository.adoptPublished(ApiPost(id = "a9", content = "de A")) }
        }

        assertThat(repository.feedCacheSnapshot!!.map { it.id }).containsExactly("b1")
    }

    @Test
    fun `a like tapped by A and written after B was adopted is not written`() = runTest {
        seed(ApiPost(id = "p1", content = "a", likeCount = 0))
        val ticketOfA = fence.ticket()

        owner.id = null
        transition.bumpGeneration()
        fence.close { repository.clear() }
        owner.id = "B"
        transition.bumpGeneration()
        coEvery { api.getFeed(null, any()) } returns page(listOf(ApiPost(id = "p1", content = "a", likeCount = 0)), hasMore = true)
        repository.refresh()

        val refused = runCatching { withAccountTicket(ticketOfA) { repository.toggleLike("p1") } }.exceptionOrNull()

        assertThat(refused).isInstanceOf(me.meeshy.sdk.session.AccountClosedException::class.java)
        assertThat(repository.cachedPost("p1")!!.isLikedByMe).isNotEqualTo(true)
    }

    @Test
    fun `a rollback of A's like landing after B was adopted does not touch B's copy`() = runTest {
        seed(ApiPost(id = "p1", content = "a", likeCount = 1, isLikedByMe = true))
        val ticketOfA = fence.ticket()

        owner.id = null
        transition.bumpGeneration()
        fence.close { repository.clear() }
        owner.id = "B"
        transition.bumpGeneration()
        coEvery { api.getFeed(null, any()) } returns
            page(listOf(ApiPost(id = "p1", content = "a", likeCount = 1, isLikedByMe = true)), hasMore = true)
        repository.refresh()

        withAccountTicket(ticketOfA) { repository.rollbackLike("p1", liked = false) }

        assertThat(repository.cachedPost("p1")!!.isLikedByMe).isTrue()
        assertThat(repository.cachedPost("p1")!!.likeCount).isEqualTo(1)
    }

    @Test
    fun `likes and bookmarks written concurrently off the main thread are all kept`() = runTest {
        seed(*(1..40).map { ApiPost(id = "p$it", content = "c", likeCount = 0) }.toTypedArray())

        withContext(Dispatchers.Default) {
            (1..40).map { n ->
                async {
                    repository.toggleLike("p$n")
                    repository.toggleBookmark("p$n")
                }
            }.awaitAll()
        }

        (1..40).forEach {
            val post = repository.cachedPost("p$it")!!
            assertThat(post.isLikedByMe).isTrue()
            assertThat(post.isBookmarkedByMe).isTrue()
        }
    }
}
