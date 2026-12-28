package me.meeshy.sdk.story

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runTest
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.entity.SyncMetaEntity
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.CachePolicy
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.ApiResponseMeta
import me.meeshy.sdk.model.Pagination
import me.meeshy.sdk.model.StoryDeltaCursor
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.api.StoryApi
import me.meeshy.sdk.outbox.OutboxRepository
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.Instant

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class StoryCacheSourceTest {
    private val api: StoryApi = mockk(relaxed = true)
    private val gateway = MockWebServer()
    private lateinit var db: MeeshyDatabase

    @Before
    fun setUp() {
        db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), MeeshyDatabase::class.java)
            .allowMainThreadQueries().build()
    }

    @After
    fun tearDown() {
        db.close()
        gateway.shutdown()
    }

    private fun repository(viewer: String? = "me") = StoryRepository(
        api, db, db.storyDao(), db.syncMetaDao(), OutboxRepository(db, db.outboxDao()),
        session = session(viewer),
    )

    private fun session(viewer: String?): me.meeshy.sdk.session.SessionRepository? {
        if (viewer == null) return null
        val session = mockk<me.meeshy.sdk.session.SessionRepository>(relaxed = true)
        every { session.currentUserId } returns viewer
        return session
    }

    private fun story(id: String, author: String = "u1", updatedAt: String? = "2026-11-03T08:00:00.000Z", agoHours: Long = 1) =
        ApiPost(
            id = id,
            type = "STORY",
            createdAt = Instant.now().minusSeconds(agoHours * 3600).toString(),
            updatedAt = updatedAt,
            author = ApiAuthor(id = author, username = author),
        )

    private suspend fun seed(vararg posts: ApiPost) {
        coEvery { api.list(null, any(), null) } returns ApiResponse(success = true, data = posts.toList())
        repository().refresh()
    }

    private suspend fun held() = repository().cachedStories().map { it.id }

    @Test
    fun `a warm cache revalidates by delta from the greatest updatedAt`() = runTest {
        seed(story("a", updatedAt = "2026-11-01T00:00:00.000Z"), story("b", updatedAt = "2026-11-03T08:00:00.000Z"))
        coEvery { api.list(null, any(), "2026-11-03T08:00:00.000Z") } returns
            ApiResponse(success = true, data = listOf(story("c")))

        repository().refresh()

        coVerify(exactly = 1) { api.list(null, any(), "2026-11-03T08:00:00.000Z") }
        assertThat(held()).containsExactly("a", "b", "c")
    }

    @Test
    fun `complete tombstones evict the vanished stories`() = runTest {
        seed(story("a"), story("b"))
        coEvery { api.list(null, any(), any()) } returns ApiResponse(
            success = true,
            data = emptyList(),
            meta = ApiResponseMeta(deletedStoryIds = listOf("a"), deletedStoryIdsTruncated = false),
        )

        repository().refresh()

        assertThat(held()).containsExactly("b")
    }

    @Test
    fun `truncated tombstones escalate to a full fetch that replaces the tray`() = runTest {
        seed(story("a"), story("ghost"))
        coEvery { api.list(null, any(), "2026-11-03T08:00:00.000Z") } returns ApiResponse(
            success = true,
            data = emptyList(),
            meta = ApiResponseMeta(deletedStoryIds = listOf("a"), deletedStoryIdsTruncated = true),
        )
        coEvery { api.list(null, any(), null) } returns ApiResponse(success = true, data = listOf(story("b")))

        repository().refresh()

        assertThat(held()).containsExactly("b")
    }

    @Test
    fun `a failing delta falls back to the full list`() = runTest {
        seed(story("a"))
        coEvery { api.list(null, any(), "2026-11-03T08:00:00.000Z") } throws java.io.IOException("offline")
        coEvery { api.list(null, any(), null) } returns ApiResponse(success = true, data = listOf(story("a"), story("z")))

        repository().refresh()

        assertThat(held()).containsExactly("a", "z")
    }

    @Test
    fun `a delta window left unfinished at the page cap falls back to the full list`() = runTest {
        seed(story("a"))
        coEvery { api.list(any(), any(), "2026-11-03T08:00:00.000Z") } returns ApiResponse(
            success = true,
            data = listOf(story("p")),
            pagination = Pagination(hasMore = true, nextCursor = "n"),
        )
        coEvery { api.list(null, any(), null) } returns ApiResponse(success = true, data = listOf(story("full")))

        repository().refresh()

        assertThat(held()).containsExactly("full")
    }

    @Test
    fun `revalidation purges other people's expired stories but keeps mine`() = runTest {
        seed(story("mineOld", author = "me", agoHours = 30), story("theirsOld", agoHours = 30), story("live"))
        coEvery { api.list(any(), any(), any()) } returns ApiResponse(success = true, data = emptyList())

        repository().refresh()

        assertThat(held()).containsExactly("mineOld", "live")
    }

    @Test
    fun `the expiry sweep removes dead stories and reports their ids`() = runTest {
        seed(story("mineOld", author = "me", agoHours = 30), story("theirsOld", agoHours = 30), story("live"))

        val removed = repository().sweepExpired()

        assertThat(removed).containsExactly("theirsOld")
        assertThat(held()).containsExactly("mineOld", "live")
    }

    @Test
    fun `a delta never regresses a story already seen on this device`() = runTest {
        seed(story("a").copy(isViewedByMe = true))
        coEvery { api.list(null, any(), any()) } returns
            ApiResponse(success = true, data = listOf(story("a").copy(isViewedByMe = false, updatedAt = "2026-11-04T00:00:00.000Z")))

        repository().refresh()

        assertThat(repository().cachedStories().single().isViewedByMe).isTrue()
    }

    @Test
    fun `viewed, reaction and comment events fold into the cached story`() = runTest {
        seed(story("a").copy(viewCount = 1, commentCount = 0))
        val repo = repository()

        assertThat(repo.applyStoryViewed("a", 5)).isTrue()
        assertThat(repo.applyStoryReaction("a", "🔥", "u9", "me", 1)).isTrue()
        assertThat(repo.applyStoryCommentCount("a", 3)).isTrue()
        assertThat(repo.applyStoryViewed("unknown", 1)).isFalse()

        val a = repo.cachedStories().single()
        assertThat(a.viewCount).isEqualTo(5)
        assertThat(a.reactionSummary).containsExactly("🔥", 1)
        assertThat(a.commentCount).isEqualTo(3)
    }

    /** Le plateau sur le VRAI client HTTP et le vrai décodeur, son horloge avançant avec le temps du test (#26655). */
    private fun TestScope.tray(): StoryCacheSource {
        val openedAt = System.currentTimeMillis()
        val config = MeeshyConfig(apiBaseUrl = gateway.url("/api/v1/").toString(), socketUrl = "x")
        return StoryCacheSource(
            database = db,
            storyDao = db.storyDao(),
            syncMetaDao = db.syncMetaDao(),
            storyApi = MeeshyApi.create(config, InMemoryTokenStore()).service(StoryApi::class.java),
            clock = object : CacheClock {
                override fun nowMillis() = openedAt + currentTime
            },
            viewerId = { "me" },
        )
    }

    /** Une story telle que la route la sert (`postInclude`, `routes/posts/feed.ts`). */
    private fun servedStory(id: String, author: String = "ami") = """
        {"id":"$id","authorId":"$author","type":"STORY","visibility":"FRIENDS","content":"Au marché","originalLanguage":"fr",
         "translations":null,"createdAt":"${Instant.now().minusSeconds(3_600)}","updatedAt":"$TOUCHED",
         "expiresAt":"${Instant.now().plusSeconds(60_000)}","likeCount":0,"commentCount":0,"viewCount":2,"reactionSummary":{},
         "isPinned":false,"isEdited":false,"media":[],"isViewedByMe":false,
         "author":{"id":"$author","username":"$author","displayName":null,"avatar":null}}
    """

    /** L'enveloppe de `GET /posts/feed/stories`, la même sur la passerelle de production et sur celle de dev. */
    private fun serve(vararg stories: String, meta: String = """{"deletedStoryIds":[],"deletedStoryIdsTruncated":false}""") {
        answer(
            200,
            """{"success":true,"data":[${stories.joinToString()}],"pagination":{"limit":50,"hasMore":false,"nextCursor":null},"meta":$meta}""",
        )
    }

    private fun answer(status: Int, body: String) {
        gateway.enqueue(MockResponse().setResponseCode(status).setHeader("Content-Type", "application/json").setBody(body))
    }

    /** Ce que chaque requête a demandé : `tout`, ou la date d'où part sa différence. */
    private fun asked(): List<String> =
        List(gateway.requestCount) { gateway.takeRequest().requestUrl?.queryParameter("updatedSince") ?: "tout" }

    private suspend fun StoryCacheSource.ids() = readLocal().map { it.id }

    @Test
    fun `une story que la lecture entiere ne sert plus quitte le cache`() = runTest {
        val tray = tray()
        serve(servedStory("gardee"), servedStory("retiree"))
        tray.revalidate()
        advanceTimeBy(5 * MINUTE)

        serve(servedStory("gardee"))
        tray.revalidate()

        assertThat(tray.ids()).containsExactly("gardee")
        assertThat(asked()).containsExactly("tout", "tout")
    }

    @Test
    fun `en deca de cinq minutes seule la difference se demande, et elle ne repousse pas la lecture entiere`() = runTest {
        val tray = tray()
        serve(servedStory("gardee"), servedStory("retiree"))
        tray.revalidate()

        advanceTimeBy(3 * MINUTE)
        serve(servedStory("nouvelle"))
        tray.revalidate()
        assertThat(tray.ids()).containsExactly("gardee", "retiree", "nouvelle")

        advanceTimeBy(2 * MINUTE)
        serve(servedStory("gardee"), servedStory("nouvelle"))
        tray.revalidate()
        assertThat(tray.ids()).containsExactly("gardee", "nouvelle")

        assertThat(asked()).containsExactly("tout", TOUCHED, "tout").inOrder()
    }

    @Test
    fun `une de mes stories en ligne fait relire tout le plateau des la minute`() = runTest {
        val tray = tray()
        repeat(2) { serve(servedStory("ami"), servedStory("mienne", author = "me")) }

        tray.revalidate()
        advanceTimeBy(MINUTE)
        tray.revalidate()

        assertThat(asked()).containsExactly("tout", "tout")
    }

    @Test
    fun `une lecture entiere en echec garde le plateau, et la suivante est encore entiere`() = runTest {
        val tray = tray()
        serve(servedStory("gardee"), servedStory("retiree"))
        tray.revalidate()
        advanceTimeBy(5 * MINUTE)

        answer(500, """{"success":false,"error":"Internal server error","code":"INTERNAL_ERROR"}""")
        assertThat(runCatching { tray.revalidate() }.isFailure).isTrue()
        assertThat(tray.ids()).containsExactly("gardee", "retiree")

        serve(servedStory("gardee"))
        tray.revalidate()

        assertThat(tray.ids()).containsExactly("gardee")
        assertThat(asked()).containsExactly("tout", "tout", "tout")
    }

    @Test
    fun `deux reconnexions en dix secondes ne font qu'une lecture, et la seconde coupure se rattrape ensuite`() = runTest {
        val tray = tray()
        serve(servedStory("gardee"))
        tray.catchUp()
        val caughtUpAt = currentTime
        advanceTimeBy(4_000)

        serve(servedStory("publiee pendant la coupure"))
        tray.catchUp()

        assertThat(currentTime - caughtUpAt).isEqualTo(10_000)
        assertThat(tray.ids()).containsExactly("gardee", "publiee pendant la coupure")
        assertThat(asked()).containsExactly("tout", TOUCHED).inOrder()
    }

    @Test
    fun `une reconnexion entendue par deux ecrans ne fait qu'une lecture`() = runTest {
        val tray = tray()
        serve(servedStory("gardee"))
        tray.revalidate()

        repeat(2) { serve() }
        listOf(async { tray.catchUp() }, async { tray.catchUp() }).awaitAll()
        assertThat(asked()).containsExactly("tout", TOUCHED).inOrder()
    }

    @Test
    fun `les stories disparues que la passerelle nomme partent des la difference`() = runTest {
        val tray = tray()
        serve(servedStory("gardee"), servedStory("supprimee"))
        tray.revalidate()

        serve(meta = """{"deletedStoryIds":["supprimee"],"deletedStoryIdsTruncated":false}""")
        tray.revalidate()

        assertThat(tray.ids()).containsExactly("gardee")
        assertThat(asked()).containsExactly("tout", TOUCHED).inOrder()
    }

    @Test
    fun `une story arrivee en direct ne fait pas sauter celles que la coupure a tues`() = runTest {
        val tray = tray()
        serve(servedStory("gardee"))
        tray.revalidate()

        tray.upsertLocal(story("en direct", updatedAt = "2026-11-03T09:00:00.000Z"), ticket = null)
        serve(servedStory("tue par la coupure"))
        tray.catchUp()

        assertThat(asked()).containsExactly("tout", TOUCHED).inOrder()
        assertThat(tray.ids()).containsExactly("gardee", "en direct", "tue par la coupure")
    }

    @Test
    fun `une story supprimee pendant une lecture ne revient pas avec elle`() = runTest {
        val repo = repository()
        coEvery { api.list(null, any(), any()) } coAnswers {
            repo.removeCachedStory("supprimee")
            ApiResponse(success = true, data = listOf(story("gardee"), story("supprimee")))
        }

        repo.refresh()
        assertThat(held()).containsExactly("gardee")

        repo.refresh()
        assertThat(held()).containsExactly("gardee")
        coVerify(exactly = 1) { api.list(null, any(), TOUCHED) }
    }

    @Test
    fun `une story retiree par la lecture entiere ne s'ouvre plus de memoire`() = runTest {
        val repo = repository()
        coEvery { api.list(null, any(), null) } returns ApiResponse(success = true, data = listOf(story("gardee"), story("retiree")))
        repo.refresh()
        listOf("gardee", "retiree").forEach { repo.cache(story(it)) }

        db.syncMetaDao().upsert(SyncMetaEntity(StoryCacheSource.RESOURCE_KEY, System.currentTimeMillis() - 5 * MINUTE))
        coEvery { api.list(null, any(), null) } returns ApiResponse(success = true, data = listOf(story("gardee")))
        repo.refresh()

        assertThat(repo.cachedPost("retiree")).isNull()
        assertThat(repo.cachedPost("gardee")).isNotNull()
    }

    @Test
    fun `un plateau perime se relit toujours en entier, seule lecture qui le rende frais`() {
        assertThat(CachePolicy.Stories.freshForMillis).isAtLeast(StoryDeltaCursor.WHOLE_READ_INTERVAL_MILLIS)
    }

    /** Une passerelle qui ne connaît pas la différence : elle sert tout, sans rien dire de ce qui a disparu. */
    @Test
    fun `une passerelle muette sur les disparitions les fait partir a la lecture entiere`() = runTest {
        val tray = tray()
        serve(servedStory("gardee"), servedStory("supprimee"), meta = "null")
        tray.revalidate()

        serve(servedStory("gardee"), meta = "null")
        tray.revalidate()
        assertThat(tray.ids()).contains("gardee")

        advanceTimeBy(5 * MINUTE)
        serve(servedStory("gardee"), meta = "null")
        tray.revalidate()
        assertThat(tray.ids()).containsExactly("gardee")
    }

    private companion object {
        const val MINUTE = 60_000L
        const val TOUCHED = "2026-11-03T08:00:00.000Z"
    }
}
