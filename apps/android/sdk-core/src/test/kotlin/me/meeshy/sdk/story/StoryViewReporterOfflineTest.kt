package me.meeshy.sdk.story

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.sdk.model.analytics.ContentSurface
import me.meeshy.sdk.model.analytics.SocialEvent
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.StoryApi
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.post.ReaderEvents
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Voir une story hors ligne : le registre durable la grise aussitôt, UNE ligne d'outbox par story part au retour du réseau. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class StoryViewReporterOfflineTest {

    private lateinit var db: MeeshyDatabase
    private val api: StoryApi = mockk(relaxed = true)
    private val ledger = InMemoryStoryViewedLedger()
    private val scheduled = Channel<Unit>(Channel.UNLIMITED)

    @Before
    fun setUp() {
        db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), MeeshyDatabase::class.java)
            .allowMainThreadQueries().build()
    }

    @After
    fun tearDown() = db.close()

    private val outbox get() = OutboxRepository(db, db.outboxDao())

    private val sent = mutableListOf<List<SocialEvent>>()
    private var answer: NetworkResult<Unit> = NetworkResult.Success(Unit)

    /** Un processus de l'application : son lot, et ce qu'il a déjà confié. */
    private fun reporter(batches: CoroutineScope) = StoryViewReporter(
        stories = StoryRepository(api, db, db.storyDao(), db.syncMetaDao(), outbox),
        outbox = outbox,
        flush = { scheduled.trySend(Unit) },
        ledger = ledger,
        events = ReaderEvents(
            deliver = { batch ->
                sent += batch.map { it.event }
                answer
            },
            owner = { "me" },
            scope = batches,
        ),
        viewer = { "me" },
        nowMillis = { 42L },
    )

    @Test
    fun `une vue hors ligne est inscrite au registre et enfilee une seule fois par story`() = runTest {
        val id = "5f1d7f3a9b1e8a0012345678"
        answer = NetworkResult.Failure(ApiError("hors ligne", code = "NETWORK"))

        reporter(this).report(id)
        scheduled.receive()
        reporter(this).report(id)
        scheduled.receive()

        assertThat(ledger.viewed()).containsExactly(id, 42L)
        assertThat(db.outboxDao().pendingTargets(listOf(OutboxKind.MARK_STORY_VIEWED.name))).containsExactly(id)
    }

    @Test
    fun `dix slides regardees a la suite partent en lots, et une slide revue ne renvoie pas sa vue`() = runTest {
        val ids = (0..9).map { "5f1d7f3a9b1e8a001234567$it" }
        val batches = TestScope(StandardTestDispatcher())
        val reporter = reporter(batches)

        ids.forEach { reporter.report(it) }
        ids.forEach { reporter.report(it) }
        batches.advanceUntilIdle()

        assertThat(sent.single()).containsExactlyElementsIn(ids.map { SocialEvent.View(it, surface = ContentSurface.STORY) })
        assertThat(ledger.viewed().keys).containsExactlyElementsIn(ids)
        coVerify(exactly = 0) { api.markViewed(any()) }
    }

    @Test
    fun `une story disparue ne se rejoue pas`() = runTest {
        answer = NetworkResult.Failure(ApiError("introuvable", code = "POST_NOT_FOUND", httpStatus = 404))

        val batches = TestScope(StandardTestDispatcher())

        reporter(batches).report("5f1d7f3a9b1e8a0012345678")
        batches.advanceUntilIdle()

        assertThat(sent).hasSize(1)

        assertThat(db.outboxDao().pendingTargets(listOf(OutboxKind.MARK_STORY_VIEWED.name))).isEmpty()
    }

    @Test
    fun `une story vue ici seulement se grise sans rien envoyer ni mettre en file`() = runTest {
        val id = "5f1d7f3a9b1e8a0012345678"
        val batches = TestScope(StandardTestDispatcher())

        reporter(batches).seenHereOnly(id)
        batches.advanceUntilIdle()

        assertThat(ledger.viewed()).containsExactly(id, 42L)
        assertThat(sent).isEmpty()
        assertThat(db.outboxDao().pendingTargets(listOf(OutboxKind.MARK_STORY_VIEWED.name))).isEmpty()
    }

    @Test
    fun `un identifiant local reste vu en local sans jamais partir`() = runTest {
        reporter(this).report("pending_abc")

        assertThat(ledger.viewed()).containsExactly("pending_abc", 42L)
        assertThat(db.outboxDao().pendingTargets(listOf(OutboxKind.MARK_STORY_VIEWED.name))).isEmpty()
    }
}
