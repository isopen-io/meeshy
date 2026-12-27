package me.meeshy.sdk.user

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.ProfileExpansion
import me.meeshy.sdk.model.PublicProfile
import me.meeshy.sdk.model.TimelinePoint
import me.meeshy.sdk.model.UserStats
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.UserApi
import me.meeshy.sdk.notModifiedResponse
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.servedResponse
import me.meeshy.sdk.session.SessionRepository
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class UserRepositoryPublicProfileTest {

    private val profile = PublicProfile(
        user = MeeshyUser(id = "u1", username = "bob"),
        stats = UserStats(totalMessages = 4),
    )

    private fun repo(api: UserApi, me: String? = "me-1") = UserRepository(
        userApi = api,
        sessionRepository = mockk<SessionRepository>(relaxed = true).also {
            coEvery { it.currentUserId } returns me
        },
        outboxRepository = mockk<OutboxRepository>(relaxed = true),
    )

    @Test
    fun `a third-party profile reads its stats from the same document`() = runTest {
        val api = mockk<UserApi>()
        coEvery { api.getPublicProfile("bob", "stats,presence") } returns
            ApiResponse(success = true, data = profile)

        val result = repo(api).getPublicProfile("bob")

        assertThat((result as NetworkResult.Success).data.stats?.totalMessages).isEqualTo(4)
        coVerify(exactly = 0) { api.getUserStats(any()) }
        coVerify(exactly = 0) { api.getMyStats(any()) }
    }

    @Test
    fun `relation is requested only when asked`() = runTest {
        val api = mockk<UserApi>()
        coEvery { api.getPublicProfile("bob", "stats,presence,relation,circle") } returns
            ApiResponse(success = true, data = profile)

        repo(api).getPublicProfile("bob", ProfileExpansion.entries.toSet())

        coVerify { api.getPublicProfile("bob", "stats,presence,relation,circle") }
    }

    @Test
    fun `getProfile projects the public profile onto the user`() = runTest {
        val api = mockk<UserApi>()
        coEvery { api.getPublicProfile("bob", "stats,presence") } returns
            ApiResponse(success = true, data = profile)

        val result = repo(api).getProfile("bob")

        assertThat((result as NetworkResult.Success).data.id).isEqualTo("u1")
    }

    @Test
    fun `my own stats go through me-stats, never users-id-stats`() = runTest {
        val api = mockk<UserApi>()
        coEvery { api.getMyStats(null) } returns servedResponse(UserStats(totalMessages = 9), etag = null)

        val result = repo(api, me = "me-1").getUserStats("me-1")

        assertThat((result as NetworkResult.Success).data.totalMessages).isEqualTo(9)
        coVerify(exactly = 0) { api.getUserStats(any()) }
    }

    @Test
    fun `reopening my page replays the validator and a 304 serves what is held (#26652)`() = runTest {
        val api = mockk<UserApi>()
        coEvery { api.getMyStats(null) } returns servedResponse(UserStats(totalMessages = 9), etag = "\"v1\"")
        coEvery { api.getMyStats("\"v1\"") } returns notModifiedResponse()
        coEvery { api.getUserStatsTimeline(30, null) } returns servedResponse(emptyList(), etag = "\"t1\"")
        coEvery { api.getUserStatsTimeline(30, "\"t1\"") } returns notModifiedResponse()
        val repository = repo(api, me = "me-1")

        repository.getUserStats("me-1")
        repository.getUserStatsTimeline()

        assertThat(repository.getUserStats("me-1")).isEqualTo(NetworkResult.Success(UserStats(totalMessages = 9)))
        assertThat(repository.getUserStatsTimeline()).isEqualTo(NetworkResult.Success(emptyList<TimelinePoint>()))
    }

    @Test
    fun `the stats held for one account are never replayed for the next`() = runTest {
        var me = "me-1"
        val api = mockk<UserApi>()
        coEvery { api.getMyStats(null) } returns servedResponse(UserStats(totalMessages = 9), etag = "\"v1\"")
        val repository = UserRepository(
            userApi = api,
            sessionRepository = mockk<SessionRepository>(relaxed = true).also { every { it.currentUserId } answers { me } },
            outboxRepository = mockk<OutboxRepository>(relaxed = true),
        )
        repository.getMyStats()
        me = "me-2"

        repository.getMyStats()

        coVerify(exactly = 2) { api.getMyStats(null) }
    }

    @Test
    fun `the posts tab reads the stats its profile has just carried (#26653)`() = runTest {
        val api = mockk<UserApi>()
        coEvery { api.getPublicProfile("u1", any()) } returns ApiResponse(success = true, data = profile)
        val repository = repo(api)

        repository.getPublicProfile("u1")

        assertThat(repository.getUserStats("u1")).isEqualTo(NetworkResult.Success(UserStats(totalMessages = 4)))
        coVerify(exactly = 0) { api.getUserStats(any()) }
    }

    @Test
    fun `a stats read joins the profile read in flight, and falls back when it carries none`() = runTest {
        val api = mockk<UserApi>()
        val served = CompletableDeferred<ApiResponse<PublicProfile>>()
        coEvery { api.getPublicProfile("u1", any()) } coAnswers { served.await() }
        coEvery { api.getUserStats("u1") } returns ApiResponse(success = true, data = UserStats(totalMessages = 7))
        val repository = repo(api)

        val opening = async { repository.getPublicProfile("u1") }
        runCurrent()
        val stats = async { repository.getUserStats("u1") }
        runCurrent()
        coVerify(exactly = 0) { api.getUserStats(any()) }
        served.complete(ApiResponse(success = true, data = profile.copy(stats = null)))

        opening.await()
        assertThat(stats.await()).isEqualTo(NetworkResult.Success(UserStats(totalMessages = 7)))
    }

    @Test
    fun `another user's stats keep the legacy route for unmigrated callers`() = runTest {
        val api = mockk<UserApi>()
        coEvery { api.getUserStats("u2") } returns ApiResponse(success = true, data = UserStats())

        repo(api, me = "me-1").getUserStats("u2")

        coVerify(exactly = 1) { api.getUserStats("u2") }
        coVerify(exactly = 0) { api.getMyStats(any()) }
    }
}
