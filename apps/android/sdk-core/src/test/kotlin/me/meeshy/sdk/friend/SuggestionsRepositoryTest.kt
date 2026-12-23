package me.meeshy.sdk.friend

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.encodeToString
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.entity.SuggestionEntity
import me.meeshy.core.database.entity.SyncMetaEntity
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.cache.valueOrNull
import me.meeshy.sdk.model.friend.FriendSuggestion
import me.meeshy.sdk.model.friend.FriendSuggestionReason
import me.meeshy.sdk.model.friend.FriendSuggestionReasonWire
import me.meeshy.sdk.model.friend.FriendSuggestionsPayload
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.NetworkResult
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class SuggestionsRepositoryTest {

    private val friendRepository: FriendRepository = mockk()
    private lateinit var db: MeeshyDatabase

    @Before
    fun setUp() {
        db = Room.inMemoryDatabaseBuilder(
            ApplicationProvider.getApplicationContext(),
            MeeshyDatabase::class.java,
        ).allowMainThreadQueries().build()
    }

    @After
    fun tearDown() {
        db.close()
    }

    private fun user(id: String) = FriendSuggestion(
        id = id,
        username = id,
        displayName = id,
        reasons = listOf(FriendSuggestionReasonWire(kind = FriendSuggestionReasonWire.KIND_MUTUAL_FRIENDS, count = 2)),
    )

    private fun served(users: List<FriendSuggestion>) =
        NetworkResult.Success(FriendSuggestionsPayload(day = "2026-12-02", dailyLimit = 10, suggestions = users))

    private class FixedClock(private val now: Long) : CacheClock {
        override fun nowMillis(): Long = now
    }

    private fun source(clock: CacheClock = FixedClock(1_000L)) =
        RoomSuggestionsSource(db, db.suggestionDao(), db.syncMetaDao(), friendRepository, clock)

    private fun repository() =
        SuggestionsRepository(db, db.suggestionDao(), db.syncMetaDao(), friendRepository)

    // ── RoomSuggestionsSource ────────────────────────────────────────────────

    @Test
    fun `revalidate fetches the daily suggestions and records the sync time`() = runTest {
        val users = listOf(user("alice"), user("bob"))
        coEvery { friendRepository.suggestions() } returns served(users)
        val source = source(FixedClock(1_234L))

        source.revalidate()

        assertThat(source.observe().first()).isEqualTo(users)
        assertThat(source.lastSyncedAt().first()).isEqualTo(1_234L)
    }

    @Test
    fun `revalidate preserves the gateway ranking order via sortIndex`() = runTest {
        // Insertion order deliberately not alphabetical — the gateway's ranking is
        // the SSOT and must round-trip, never be re-sorted by SQL.
        val ranked = listOf(user("zoe"), user("amy"), user("mike"))
        coEvery { friendRepository.suggestions() } returns served(ranked)

        source().revalidate()

        assertThat(db.suggestionDao().observeAll().first().map { it.userId })
            .containsExactly("zoe", "amy", "mike").inOrder()
        assertThat(source().observe().first()).isEqualTo(ranked)
    }

    @Test
    fun `observe is null on a cold cache before any sync`() = runTest {
        assertThat(source().observe().first()).isNull()
        assertThat(source().lastSyncedAt().first()).isNull()
    }

    @Test
    fun `a synced-but-empty list reads back as empty content, not a cold cache`() = runTest {
        coEvery { friendRepository.suggestions() } returns served(emptyList())

        source().revalidate()

        // Empty list (not null) → the surface renders a real "no one to suggest",
        // distinct from a cold spinner.
        assertThat(source().observe().first()).isEqualTo(emptyList<FriendSuggestion>())
        assertThat(source().lastSyncedAt().first()).isNotNull()
    }

    @Test
    fun `revalidate drops rows absent from the latest sync`() = runTest {
        coEvery { friendRepository.suggestions() } returnsMany listOf(
            served(listOf(user("alice"), user("bob"))),
            served(listOf(user("bob"))),
        )
        val source = source()

        source.revalidate()
        source.revalidate()

        assertThat(source.observe().first()).isEqualTo(listOf(user("bob")))
    }

    @Test
    fun `a later empty sync clears a previously populated cache`() = runTest {
        coEvery { friendRepository.suggestions() } returnsMany listOf(
            served(listOf(user("alice"))),
            served(emptyList()),
        )
        val source = source()

        source.revalidate()
        source.revalidate()

        assertThat(source.observe().first()).isEqualTo(emptyList<FriendSuggestion>())
    }

    @Test
    fun `a cold revalidation failure throws and leaves the cache cold`() = runTest {
        coEvery { friendRepository.suggestions() } returns NetworkResult.Failure(ApiError("boom"))
        val source = source()

        val thrown = runCatching { source.revalidate() }.exceptionOrNull()

        assertThat(thrown).isInstanceOf(SuggestionsSyncException::class.java)
        assertThat(thrown).hasMessageThat().isEqualTo("boom")
        assertThat(source.observe().first()).isNull()
        assertThat(source.lastSyncedAt().first()).isNull()
    }

    @Test
    fun `a failed revalidation keeps the previously cached list`() = runTest {
        val users = listOf(user("alice"))
        coEvery { friendRepository.suggestions() } returnsMany listOf(
            served(users),
            NetworkResult.Failure(ApiError("down")),
        )
        val source = source(FixedClock(7L))
        source.revalidate()

        runCatching { source.revalidate() }

        assertThat(source.observe().first()).isEqualTo(users)
        assertThat(source.lastSyncedAt().first()).isEqualTo(7L)
    }

    @Test
    fun `the reasons round-trip through the cache`() = runTest {
        coEvery { friendRepository.suggestions() } returns served(listOf(user("alice")))

        source().revalidate()

        assertThat(source().observe().first()!!.single().primaryReason).isEqualTo(FriendSuggestionReason.MutualFriends(2))
    }

    @Test
    fun `a cached row that no longer decodes is dropped, never fatal`() = runTest {
        db.suggestionDao().upsertAll(listOf(SuggestionEntity(userId = "old", payload = "not json", sortIndex = 0, cachedAt = 1L)))
        seedCache(listOf(user("eve")), syncedAt = 5_000L)

        assertThat(source().observe().first()).isEqualTo(listOf(user("eve")))
    }

    // ── dismiss ──────────────────────────────────────────────────────────────

    @Test
    fun `dismiss removes the person at once and tells the gateway`() = runTest {
        seedCache(listOf(user("zoe"), user("amy"), user("mike")), syncedAt = 5_000L)
        coEvery { friendRepository.dismissSuggestion("amy") } returns NetworkResult.Success(Unit)

        val result = source().dismiss("amy")

        assertThat(result).isEqualTo(NetworkResult.Success(Unit))
        assertThat(source().observe().first()!!.map { it.id }).containsExactly("zoe", "mike").inOrder()
        coVerify(exactly = 1) { friendRepository.dismissSuggestion("amy") }
    }

    @Test
    fun `a refused dismiss puts the person back at the same rank`() = runTest {
        seedCache(listOf(user("zoe"), user("amy"), user("mike")), syncedAt = 5_000L)
        coEvery { friendRepository.dismissSuggestion("amy") } returns NetworkResult.Failure(ApiError("down"))

        val result = source().dismiss("amy")

        assertThat(result).isInstanceOf(NetworkResult.Failure::class.java)
        assertThat(source().observe().first()!!.map { it.id }).containsExactly("zoe", "amy", "mike").inOrder()
    }

    @Test
    fun `dismissing a blank id is inert`() = runTest {
        source().dismiss(" ")

        coVerify(exactly = 0) { friendRepository.dismissSuggestion(any()) }
    }

    // ── SuggestionsRepository (SWR wiring) ───────────────────────────────────

    @Test
    fun `suggestionsStream emits Empty then paints the fetched suggestions`() = runTest {
        val users = listOf(user("carol"), user("dan"))
        coEvery { friendRepository.suggestions() } returns served(users)

        repository().suggestionsStream().test {
            assertThat(awaitItem()).isEqualTo(CacheResult.Empty)
            // A live revalidate can flip through a transient Syncing frame while the
            // two backing Room flows (rows + sync_meta) settle; drain until the
            // fetched list actually paints (the behaviour that matters).
            var painted = awaitItem()
            while (painted.valueOrNull != users) painted = awaitItem()
            assertThat(painted.valueOrNull).isEqualTo(users)
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `suggestionsStream paints instantly from a pre-seeded cache without a cold Empty`() = runTest {
        // Simulate a fresh process (cold launch) whose Room already holds the last
        // synced suggestions — the whole point of the durable cache: no spinner.
        val cached = listOf(user("eve"), user("finn"))
        seedCache(cached, syncedAt = 5_000L)
        coEvery { friendRepository.suggestions() } returns served(cached)

        val first = repository().suggestionsStream().first()

        assertThat(first).isNotEqualTo(CacheResult.Empty)
        assertThat(first.valueOrNull).isEqualTo(cached)
    }

    @Test
    fun `suggestionsStream reports a cold failure through onSyncError`() = runTest {
        coEvery { friendRepository.suggestions() } returns NetworkResult.Failure(ApiError("offline"))
        val errors = mutableListOf<Throwable>()

        repository().suggestionsStream(onSyncError = { errors += it }).test {
            assertThat(awaitItem()).isEqualTo(CacheResult.Empty)
            cancelAndIgnoreRemainingEvents()
        }

        assertThat(errors).hasSize(1)
        assertThat(errors.single()).hasMessageThat().isEqualTo("offline")
    }

    @Test
    fun `opening the friends view clears the new suggestions, and the seen day never goes back`() = runTest {
        val queue = listOf(
            user("gil").copy(suggestedOn = "2026-12-23"),
            user("hana").copy(suggestedOn = "2026-12-23"),
            user("ines").copy(suggestedOn = "2026-12-22"),
        )
        seedCache(queue, syncedAt = 5_000L)
        coEvery { friendRepository.suggestions() } returns served(queue)
        val repository = repository()

        assertThat(repository.newSuggestionCount().first { it > 0 }).isEqualTo(2)

        repository.markSeen(queue)
        repository.markSeen(listOf(user("ines").copy(suggestedOn = "2026-12-22")))

        assertThat(db.syncMetaDao().lastSyncedAt(SuggestionsRepository.SEEN_DAY_KEY))
            .isEqualTo(java.time.LocalDate.of(2026, 12, 23).toEpochDay())
        assertThat(repository.newSuggestionCount().first()).isEqualTo(0)
    }

    private suspend fun seedCache(users: List<FriendSuggestion>, syncedAt: Long) {
        db.suggestionDao().upsertAll(
            users.mapIndexed { index, u ->
                SuggestionEntity(
                    userId = u.id,
                    payload = MeeshyApi.json.encodeToString(u),
                    sortIndex = index,
                    cachedAt = syncedAt,
                )
            },
        )
        db.syncMetaDao().upsert(SyncMetaEntity(RoomSuggestionsSource.RESOURCE_KEY, syncedAt))
    }
}
