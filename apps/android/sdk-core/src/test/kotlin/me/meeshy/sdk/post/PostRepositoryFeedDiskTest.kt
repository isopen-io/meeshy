package me.meeshy.sdk.post

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.cache.KeyedJsonDocument
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostTranslationEntry
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.Pagination
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.api.CommentSettingsResult
import me.meeshy.sdk.net.api.PostApi
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.session.AccountTicket
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Test
import java.io.IOException

/**
 * #14263 — le fil se sert du disque d'abord : un démarrage à froid hors ligne montre les publications déjà vues, même
 * périmées, au lieu de « Impossible de charger le fil ». Seul un disque vide rend le fil vide.
 */
class PostRepositoryFeedDiskTest {

    private val api: PostApi = mockk(relaxed = true)
    private val outbox: OutboxRepository = mockk(relaxed = true)

    /** L'horloge que le témoin avance : un fil lu frais vieillit pendant qu'il reste ouvert. */
    private class MovingClock(var now: Long) : CacheClock {
        override fun nowMillis(): Long = now
    }

    private val clock = MovingClock(NOW)

    /** Un disque en mémoire : comme l'écrivain de l'appareil, il garde la page sans faire attendre l'appelant. */
    private class MemoryFeedDisk(var stored: KeyedJsonDocument<List<ApiPost>>? = null) : FeedDiskCache {
        val writes = mutableListOf<List<ApiPost>>()
        override suspend fun read(): KeyedJsonDocument<List<ApiPost>>? = stored
        override fun keep(posts: List<ApiPost>, ticket: AccountTicket?, fetchedAt: Long?) {
            writes += posts
            stored = KeyedJsonDocument(posts, fetchedAt ?: NOW)
        }
    }

    private fun repository(disk: FeedDiskCache) = PostRepository(api, outbox, clock, null, disk)

    private fun served(vararg ids: String) =
        ApiResponse(success = true, data = ids.map { ApiPost(id = it) }, pagination = Pagination(nextCursor = null, hasMore = false))

    private fun acceptsDeletionAndRepost() {
        coEvery { api.delete(any()) } returns ApiResponse(success = true, data = Unit)
        coEvery { api.repost(any(), any(), any()) } returns ApiResponse(success = true, data = ApiPost(id = "mine", type = "POST"))
    }

    private fun offline() {
        coEvery { api.getFeed(any(), any()) } throws IOException("offline")
    }

    private fun CacheResult<List<ApiPost>>.postIds(): List<String> = when (this) {
        is CacheResult.Fresh -> value
        is CacheResult.Stale -> value
        is CacheResult.Syncing -> value.orEmpty()
        CacheResult.Empty -> emptyList()
        is CacheResult.Failed -> value.orEmpty()
    }.map { it.id }

    @Test
    fun `a cold start without network serves the feed kept on disk`() = runTest {
        offline()
        val disk = MemoryFeedDisk(KeyedJsonDocument(listOf(ApiPost(id = "p1"), ApiPost(id = "p2")), NOW - 10 * MINUTE))
        var failures = 0

        repository(disk).feedStream(onSyncError = { failures++ }).test {
            val first = awaitItem()
            assertThat(first).isInstanceOf(CacheResult.Stale::class.java)
            assertThat(first.postIds()).containsExactly("p1", "p2").inOrder()
            cancelAndIgnoreRemainingEvents()
        }
        assertThat(failures).isEqualTo(1)
    }

    @Test
    fun `a feed kept on disk past its keep window is still served while it revalidates`() = runTest {
        offline()
        val disk = MemoryFeedDisk(KeyedJsonDocument(listOf(ApiPost(id = "old")), NOW - 30 * DAY))

        repository(disk).feedStream().test {
            val first = awaitItem()
            assertThat(first).isInstanceOf(CacheResult.Syncing::class.java)
            assertThat(first.postIds()).containsExactly("old")
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `an empty disk is the only cold start that shows an empty feed`() = runTest {
        offline()

        repository(MemoryFeedDisk()).feedStream().test {
            assertThat(awaitItem()).isEqualTo(CacheResult.Empty)
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `the first page read from the gateway is kept on disk for the next cold start`() = runTest {
        val page = listOf(ApiPost(id = "n1"), ApiPost(id = "n2"))
        coEvery { api.getFeed(any(), any()) } returns ApiResponse(success = true, data = page, pagination = Pagination(nextCursor = null, hasMore = false))
        val disk = MemoryFeedDisk()

        repository(disk).refresh()

        assertThat(disk.writes.single().map { it.id }).containsExactly("n1", "n2").inOrder()
    }

    @Test
    fun `the first page the feed stream reads from the gateway is kept on disk, even though the stream moves on`() = runTest {
        val page = listOf(ApiPost(id = "n1"), ApiPost(id = "n2"))
        coEvery { api.getFeed(any(), any()) } returns ApiResponse(success = true, data = page, pagination = Pagination(nextCursor = null, hasMore = false))
        val disk = MemoryFeedDisk()

        repository(disk).feedStream().test {
            assertThat(awaitItem()).isEqualTo(CacheResult.Empty)
            assertThat(awaitItem().postIds()).containsExactly("n1", "n2").inOrder()
            cancelAndIgnoreRemainingEvents()
        }

        assertThat(disk.writes.map { posts -> posts.map { it.id } }).containsExactly(listOf("n1", "n2"))
    }

    @Test
    fun `the network page replaces the disk feed once it arrives`() = runTest {
        val page = listOf(ApiPost(id = "n1"))
        coEvery { api.getFeed(any(), any()) } returns ApiResponse(success = true, data = page, pagination = Pagination(nextCursor = null, hasMore = false))
        val disk = MemoryFeedDisk(KeyedJsonDocument(listOf(ApiPost(id = "d1")), NOW - 10 * MINUTE))

        repository(disk).feedStream().test {
            assertThat(awaitItem().postIds()).containsExactly("d1")
            assertThat(awaitItem().postIds()).containsExactly("n1")
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `a deleted post leaves the feed and the disk without another reading of the feed`() = runTest {
        val readAt = NOW - 10 * MINUTE
        val disk = MemoryFeedDisk(KeyedJsonDocument(listOf(ApiPost(id = "p1"), ApiPost(id = "p2")), readAt))
        coEvery { api.delete("p1") } returns ApiResponse(success = true, data = Unit)
        val repo = repository(disk)

        repo.delete("p1")

        assertThat(repo.feedCacheSnapshot?.map { it.id }).containsExactly("p2")
        assertThat(disk.stored?.value?.map { it.id }).containsExactly("p2")
        assertThat(disk.stored?.fetchedAt).isEqualTo(readAt)
        coVerify(exactly = 0) { api.getFeed(any(), any()) }
    }

    @Test
    fun `a refused deletion keeps the post in the feed and on the disk`() = runTest {
        val disk = MemoryFeedDisk(KeyedJsonDocument(listOf(ApiPost(id = "p1")), NOW))
        coEvery { api.delete("p1") } throws IOException("offline")

        repository(disk).delete("p1")

        assertThat(disk.writes).isEmpty()
    }

    @Test
    fun `a repost joins the head of the feed and of the disk without another reading of the feed`() = runTest {
        val disk = MemoryFeedDisk(KeyedJsonDocument(listOf(ApiPost(id = "p1")), NOW - 10 * MINUTE))
        coEvery { api.repost("p1", any(), any()) } returns ApiResponse(success = true, data = ApiPost(id = "mine", type = "POST"))
        val repo = repository(disk)

        repo.repost("p1")
        repo.repost("p1")

        assertThat(repo.feedCacheSnapshot?.map { it.id }).containsExactly("mine", "p1").inOrder()
        assertThat(disk.stored?.value?.map { it.id }).containsExactly("mine", "p1").inOrder()
        coVerify(exactly = 0) { api.getFeed(any(), any()) }
    }

    @Test
    fun `a repost served as a story or a status never enters the feed`() = runTest {
        val disk = MemoryFeedDisk(KeyedJsonDocument(listOf(ApiPost(id = "p1")), NOW))
        coEvery { api.repost("p1", any(), any()) } returnsMany listOf("STORY", "STATUS").map { ApiResponse(success = true, data = ApiPost(id = it, type = it)) }
        val repo = repository(disk)

        repo.repost("p1")
        repo.repost("p1")

        assertThat(disk.writes).isEmpty()
    }

    @Test
    fun `an open feed read ten minutes ago is not read again when a post is deleted then another reposted`() = runTest {
        acceptsDeletionAndRepost()
        coEvery { api.getFeed(any(), any()) } returns served("p1", "p2")
        clock.now = NOW - 10 * MINUTE
        val repo = repository(MemoryFeedDisk())
        repo.refresh()

        repo.feedStream().test {
            assertThat(awaitItem()).isInstanceOf(CacheResult.Fresh::class.java)
            clock.now = NOW

            repo.delete("p1")
            assertThat(awaitItem().postIds()).containsExactly("p2")
            repo.repost("p2")
            assertThat(awaitItem().postIds()).containsExactly("mine", "p2").inOrder()

            expectNoEvents()
            cancelAndIgnoreRemainingEvents()
        }
        coVerify(exactly = 1) { api.getFeed(any(), any()) }
    }

    @Test
    fun `a like, a pin and a pushed translation do not read an aged open feed again either`() = runTest {
        coEvery { api.getFeed(any(), any()) } returns served("p1")
        coEvery { api.pin("p1") } returns ApiResponse(success = true, data = Unit)
        coEvery { outbox.enqueue(any()) } returns "cmid-1"
        clock.now = NOW - 10 * MINUTE
        val repo = repository(MemoryFeedDisk())
        repo.refresh()

        repo.feedStream().test {
            awaitItem()
            clock.now = NOW

            repo.toggleLike("p1")
            repo.pinPost("p1")
            repo.applyTranslationUpdate("p1", "es", ApiPostTranslationEntry(text = "Hola"))

            cancelAndIgnoreRemainingEvents()
        }
        val row = repo.cachedPost("p1")!!
        assertThat(row.isLikedByMe).isTrue()
        assertThat(row.isPinned).isTrue()
        assertThat(row.translations?.get("es")?.text).isEqualTo("Hola")
        coVerify(exactly = 1) { api.getFeed(any(), any()) }
    }

    @Test
    fun `a feed whose reading failed is corrected without another reading, and announces none`() = runTest {
        offline()
        acceptsDeletionAndRepost()
        val disk = MemoryFeedDisk(KeyedJsonDocument(listOf(ApiPost(id = "p1"), ApiPost(id = "p2")), NOW - 10 * MINUTE))
        val repo = repository(disk)

        repo.feedStream().test {
            assertThat(awaitItem()).isInstanceOf(CacheResult.Stale::class.java)
            val failed = awaitItem() as CacheResult.Failed
            assertThat(failed.postIds()).containsExactly("p1", "p2").inOrder()

            repo.delete("p1")

            assertThat(awaitItem()).isEqualTo(CacheResult.Failed(listOf(ApiPost(id = "p2")), failed.error))
            cancelAndIgnoreRemainingEvents()
        }
        coVerify(exactly = 1) { api.getFeed(any(), any()) }
    }

    @Test
    fun `a post deleted while the feed is being read does not come back with the page served before it`() = runTest {
        acceptsDeletionAndRepost()
        val answer = CompletableDeferred<ApiResponse<List<ApiPost>>>()
        coEvery { api.getFeed(any(), any()) } coAnswers { answer.await() }
        val disk = MemoryFeedDisk(KeyedJsonDocument(listOf(ApiPost(id = "p1"), ApiPost(id = "p2")), NOW - 10 * MINUTE))
        val repo = repository(disk)

        repo.feedStream().test {
            assertThat(awaitItem().postIds()).containsExactly("p1", "p2").inOrder()

            repo.delete("p1")
            val corrected = awaitItem()
            assertThat(corrected).isInstanceOf(CacheResult.Stale::class.java)
            assertThat(corrected.postIds()).containsExactly("p2")
            answer.complete(served("p1", "p2", "p3"))

            val read = awaitItem()
            assertThat(read).isInstanceOf(CacheResult.Fresh::class.java)
            assertThat(read.postIds()).containsExactly("p2", "p3").inOrder()
            cancelAndIgnoreRemainingEvents()
        }
        assertThat(disk.stored?.value?.map { it.id }).containsExactly("p2", "p3").inOrder()
        assertThat(disk.stored?.fetchedAt).isEqualTo(NOW)
        coVerify(exactly = 1) { api.getFeed(any(), any()) }
    }

    @Test
    fun `a translation and a pin that land while the feed is being read survive the page served before them`() = runTest {
        coEvery { api.pin("p1") } returns ApiResponse(success = true, data = Unit)
        val answer = CompletableDeferred<ApiResponse<List<ApiPost>>>()
        coEvery { api.getFeed(any(), any()) } coAnswers { answer.await() }
        val repo = repository(MemoryFeedDisk(KeyedJsonDocument(listOf(ApiPost(id = "p1")), NOW - 10 * MINUTE)))

        repo.feedStream().test {
            awaitItem()
            repo.applyTranslationUpdate("p1", "es", ApiPostTranslationEntry(text = "Hola"))
            repo.pinPost("p1")
            answer.complete(served("p1", "p2"))
            cancelAndIgnoreRemainingEvents()
        }

        assertThat(repo.feedCacheSnapshot?.map { it.id }).containsExactly("p1", "p2").inOrder()
        assertThat(repo.cachedPost("p1")?.translations?.get("es")?.text).isEqualTo("Hola")
        assertThat(repo.cachedPost("p1")?.isPinned).isTrue()
        coVerify(exactly = 1) { api.getFeed(any(), any()) }
    }

    @Test
    fun `a post published or reposted while the feed is being read stays when an empty page comes back`() = runTest {
        acceptsDeletionAndRepost()
        val answer = CompletableDeferred<ApiResponse<List<ApiPost>>>()
        coEvery { api.getFeed(any(), any()) } coAnswers { answer.await() }
        val repo = repository(MemoryFeedDisk(KeyedJsonDocument(listOf(ApiPost(id = "p1")), NOW - 10 * MINUTE)))

        repo.feedStream().test {
            awaitItem()
            repo.adoptPublished(ApiPost(id = "published"))
            repo.repost("p1")
            answer.complete(served())
            cancelAndIgnoreRemainingEvents()
        }

        assertThat(repo.feedCacheSnapshot?.map { it.id }).containsExactly("mine", "published").inOrder()
        coVerify(exactly = 1) { api.getFeed(any(), any()) }
    }

    @Test
    fun `a post the queue publishes joins the feed kept on the disk, which stays as old as it is`() = runTest {
        val readAt = NOW - 10 * MINUTE
        val disk = MemoryFeedDisk(KeyedJsonDocument(listOf(ApiPost(id = "p1")), readAt))

        repository(disk).adoptPublished(ApiPost(id = "published"))

        assertThat(disk.stored?.value?.map { it.id }).containsExactly("published", "p1").inOrder()
        assertThat(disk.stored?.fetchedAt).isEqualTo(readAt)
    }

    @Test
    fun `comments closed while the feed is being read keep what the page brings`() = runTest {
        coEvery { api.updateCommentSettings("p1", any()) } returns
            ApiResponse(success = true, data = CommentSettingsResult(postId = "p1", commentsDisabled = true))
        val answer = CompletableDeferred<ApiResponse<List<ApiPost>>>()
        coEvery { api.getFeed(any(), any()) } coAnswers { answer.await() }
        val kept = ApiPost(id = "p1", content = "avant", likeCount = 1)
        val repo = repository(MemoryFeedDisk(KeyedJsonDocument(listOf(kept), NOW - 10 * MINUTE)))

        repo.feedStream().test {
            awaitItem()
            PostCommentSettingsRepository(api, repo).setCommentsDisabled("p1", disabled = true)
            answer.complete(ApiResponse(success = true, data = listOf(kept.copy(content = "après", likeCount = 7))))
            cancelAndIgnoreRemainingEvents()
        }

        assertThat(repo.cachedPost("p1")).isEqualTo(kept.copy(content = "après", likeCount = 7, commentsDisabled = true))
    }

    @Test
    fun `a correction does not make the feed look newly read, so reopening it reads it once`() = runTest {
        acceptsDeletionAndRepost()
        coEvery { api.getFeed(any(), any()) } returns served("p2")
        val repo = repository(MemoryFeedDisk(KeyedJsonDocument(listOf(ApiPost(id = "p1"), ApiPost(id = "p2")), NOW - 10 * MINUTE)))
        repo.delete("p1")
        coVerify(exactly = 0) { api.getFeed(any(), any()) }

        repo.feedStream().test {
            assertThat(awaitItem()).isInstanceOf(CacheResult.Stale::class.java)
            assertThat(awaitItem()).isInstanceOf(CacheResult.Fresh::class.java)
            cancelAndIgnoreRemainingEvents()
        }
        coVerify(exactly = 1) { api.getFeed(any(), any()) }
    }

    @Test
    fun `a pinned post says so in the feed and on the disk without another reading of the feed`() = runTest {
        val readAt = NOW - 10 * MINUTE
        val disk = MemoryFeedDisk(KeyedJsonDocument(listOf(ApiPost(id = "p1"), ApiPost(id = "p2")), readAt))
        coEvery { api.pin("p1") } returns ApiResponse(success = true, data = Unit)
        val repo = repository(disk)

        repo.pinPost("p1")
        repo.pinPost("p1")

        assertThat(repo.feedCacheSnapshot).containsExactly(ApiPost(id = "p1", isPinned = true), ApiPost(id = "p2")).inOrder()
        assertThat(disk.writes).containsExactly(listOf(ApiPost(id = "p1", isPinned = true), ApiPost(id = "p2")))
        assertThat(disk.stored?.fetchedAt).isEqualTo(readAt)
        coVerify(exactly = 0) { api.getFeed(any(), any()) }
    }

    @Test
    fun `a refused pin leaves the row and the disk as they were`() = runTest {
        val disk = MemoryFeedDisk(KeyedJsonDocument(listOf(ApiPost(id = "p1")), NOW))
        coEvery { api.pin("p1") } throws IOException("offline")
        val repo = repository(disk)

        repo.pinPost("p1")

        assertThat(repo.knownPost("p1")?.isPinned).isNull()
        assertThat(disk.writes).isEmpty()
    }

    @Test
    fun `over the real client, reading, pinning, reposting and deleting ask the feed once`() = runTest {
        val gateway = MockWebServer().apply { start() }
        val bodies = listOf(
            """{"success":true,"data":[{"id":"p1"},{"id":"p2"}],"pagination":{"nextCursor":null,"hasMore":false,"limit":20}}""",
            """{"success":true,"data":{"pinned":true}}""",
            """{"success":true,"data":{"id":"mine","type":"POST"}}""",
            """{"success":true,"data":{"deleted":true}}""",
        )
        bodies.forEach { gateway.enqueue(MockResponse().setHeader("Content-Type", "application/json").setBody(it)) }
        val service = MeeshyApi.create(
            MeeshyConfig(apiBaseUrl = gateway.url("/api/v1/").toString(), socketUrl = "x"),
            InMemoryTokenStore(),
        ).service(PostApi::class.java)
        val repo = PostRepository(service, outbox, clock, feedDisk = MemoryFeedDisk())

        repo.refresh()
        repo.pinPost("p1")
        repo.repost("p1")
        repo.delete("p2")

        val asked = List(gateway.requestCount) { gateway.takeRequest() }.map { "${it.method} ${it.requestUrl?.encodedPath}" }
        gateway.shutdown()
        assertThat(asked).containsExactly(
            "GET /api/v1/posts/feed",
            "POST /api/v1/posts/p1/pin",
            "POST /api/v1/posts/p1/repost",
            "DELETE /api/v1/posts/p2",
        ).inOrder()
        assertThat(repo.feedCacheSnapshot?.map { it.id to it.isPinned }).containsExactly("mine" to null, "p1" to true).inOrder()
    }

    @Test
    fun `an unpinned post says so in the feed`() = runTest {
        val disk = MemoryFeedDisk(KeyedJsonDocument(listOf(ApiPost(id = "p1", isPinned = true)), NOW))
        coEvery { api.unpin("p1") } returns ApiResponse(success = true, data = Unit)
        val repo = repository(disk)

        repo.unpinPost("p1")

        assertThat(repo.cachedPost("p1")?.isPinned).isFalse()
    }

    private companion object {
        const val NOW = 1_800_000_000_000L
        const val MINUTE = 60_000L
        const val DAY = 24 * 60 * MINUTE
    }
}
