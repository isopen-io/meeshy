package me.meeshy.sdk.post

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.cache.KeyedJsonDocument
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.Pagination
import me.meeshy.sdk.net.api.PostApi
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.session.AccountTicket
import org.junit.Test
import java.io.IOException

/**
 * #14263 — le fil se sert du disque d'abord : un démarrage à froid hors ligne montre les publications déjà vues, même
 * périmées, au lieu de « Impossible de charger le fil ». Seul un disque vide rend le fil vide.
 */
class PostRepositoryFeedDiskTest {

    private val api: PostApi = mockk(relaxed = true)
    private val outbox: OutboxRepository = mockk(relaxed = true)
    private val clock = object : CacheClock {
        override fun nowMillis(): Long = NOW
    }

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

    private companion object {
        const val NOW = 1_800_000_000_000L
        const val MINUTE = 60_000L
        const val DAY = 24 * 60 * MINUTE
    }
}
