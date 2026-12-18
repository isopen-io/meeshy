package me.meeshy.app.community

import androidx.lifecycle.SavedStateHandle
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.community.CommunityAppearance
import me.meeshy.sdk.community.CommunityCacheRepository
import me.meeshy.sdk.community.CommunityFetchException
import me.meeshy.sdk.community.CommunityRepository
import me.meeshy.sdk.community.InMemoryCommunityAppearanceStore
import me.meeshy.sdk.model.ApiCommunity
import me.meeshy.sdk.model.ApiCommunityMember
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.CommunityJoinOutcome
import me.meeshy.sdk.model.CommunityJoinRefusal
import me.meeshy.sdk.model.CommunityLoadFailure
import me.meeshy.sdk.model.ContentFetchFailure
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.model.report.ReportReason
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.PagedResult
import me.meeshy.sdk.model.Pagination
import me.meeshy.sdk.report.ReportRepository
import me.meeshy.sdk.session.SessionRepository
import org.junit.After
import org.junit.Before
import org.junit.Test
import java.time.Instant

@OptIn(ExperimentalCoroutinesApi::class)
class CommunityDetailViewModelTest {

    private val dispatcher = UnconfinedTestDispatcher()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private val cache: CommunityCacheRepository = mockk(relaxed = true)
    private val repository: CommunityRepository = mockk(relaxed = true)
    private val session: SessionRepository = mockk(relaxed = true)
    private val reports: ReportRepository = mockk()
    private val detail = MutableSharedFlow<CacheResult<ApiCommunity>>(replay = 1)
    private val channels = MutableSharedFlow<CacheResult<List<ApiConversation>>>(replay = 1)

    private fun community(createdBy: String = "owner", role: String? = null, isPrivate: Boolean = false) = ApiCommunity(
        id = "c1", name = "Club", createdBy = createdBy, isPrivate = isPrivate, memberCount = 4,
        members = listOfNotNull(role?.let { ApiCommunityMember(id = "m", userId = "me", role = it) }),
    )

    private fun viewModel(): CommunityDetailViewModel {
        every { session.currentUserId } returns "me"
        every { cache.detail("c1", any()) } returns detail
        every { cache.channels("c1", any()) } returns channels
        return CommunityDetailViewModel(SavedStateHandle(mapOf("communityId" to "c1")), cache, repository, session, InMemoryCommunityAppearanceStore(), reports)
    }

    @Test
    fun `the cached community paints at once with the reader's rights`() = runTest {
        val vm = viewModel()
        assertThat(vm.state.value.showSkeleton).isTrue()

        detail.emit(CacheResult.Stale(community(role = "admin"), 1))

        assertThat(vm.state.value.showSkeleton).isFalse()
        assertThat(vm.state.value.community?.name).isEqualTo("Club")
        assertThat(vm.state.value.access?.canAddChannel).isTrue()
        assertThat(vm.state.value.appearance).isNotNull()
    }

    @Test
    fun `channels load only for a member and keep their resolved title`() = runTest {
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(community(role = "member"), 0))
        channels.emit(
            CacheResult.Fresh(listOf(ApiConversation(id = "g1", type = "group", title = "Général", description = "Tout", serverMemberCount = 9)), 0),
        )

        val row = vm.state.value.channels.single()
        assertThat(row.title).isEqualTo("Général")
        assertThat(row.memberCount).isEqualTo(9)
    }

    private fun channel(id: String) = ApiConversation(id = id, type = "group", title = "Salon $id")

    private suspend fun memberWithChannels(count: Int): CommunityDetailViewModel {
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(community(role = "member"), 0))
        channels.emit(CacheResult.Fresh((1..count).map { channel("g$it") }, 0))
        return vm
    }

    @Test
    fun `a full first page of channels offers more and the next page appends without duplicates`() = runTest {
        val vm = memberWithChannels(20)
        assertThat(vm.state.value.hasMoreChannels).isTrue()
        coEvery { repository.getConversationsPaged("c1", 20, 20) } returns
            NetworkResult.Success(PagedResult(listOf(channel("g20"), channel("g21")), Pagination(hasMore = false)))

        vm.loadMoreChannels()

        assertThat(vm.state.value.channels.map { it.id }).hasSize(21)
        assertThat(vm.state.value.channels.last().id).isEqualTo("g21")
        assertThat(vm.state.value.hasMoreChannels).isFalse()
        assertThat(vm.state.value.isLoadingMoreChannels).isFalse()
    }

    @Test
    fun `a short first page of channels asks for nothing more`() = runTest {
        val vm = memberWithChannels(3)

        vm.loadMoreChannels()

        assertThat(vm.state.value.hasMoreChannels).isFalse()
        coVerify(exactly = 0) { repository.getConversationsPaged(any(), any(), any()) }
    }

    @Test
    fun `a second touch while a page is in flight sends nothing more`() = runTest {
        val vm = memberWithChannels(20)
        val gate = CompletableDeferred<NetworkResult<PagedResult<List<ApiConversation>>>>()
        coEvery { repository.getConversationsPaged("c1", 20, 20) } coAnswers { gate.await() }

        vm.loadMoreChannels()
        assertThat(vm.state.value.isLoadingMoreChannels).isTrue()
        vm.loadMoreChannels()
        gate.complete(NetworkResult.Success(PagedResult(listOf(channel("g21")), Pagination(hasMore = true))))

        coVerify(exactly = 1) { repository.getConversationsPaged("c1", 20, 20) }
        assertThat(vm.state.value.hasMoreChannels).isTrue()
    }

    @Test
    fun `a failed next page keeps the channels and stops asking until the first page is read again`() = runTest {
        val vm = memberWithChannels(20)
        coEvery { repository.getConversationsPaged("c1", 20, 20) } returns
            NetworkResult.Failure(ApiError(code = "NETWORK_ERROR", message = "offline"))

        vm.loadMoreChannels()

        assertThat(vm.state.value.channels).hasSize(20)
        assertThat(vm.state.value.hasMoreChannels).isFalse()

        channels.emit(CacheResult.Fresh((1..20).map { channel("g$it") }, 0))
        assertThat(vm.state.value.hasMoreChannels).isTrue()
    }

    @Test
    fun `a refreshed first page keeps the pages already read`() = runTest {
        val vm = memberWithChannels(20)
        coEvery { repository.getConversationsPaged("c1", 20, 20) } returns
            NetworkResult.Success(PagedResult(listOf(channel("g21")), Pagination(hasMore = false)))
        vm.loadMoreChannels()

        channels.emit(CacheResult.Fresh((1..20).map { channel("g$it") }, 0))

        assertThat(vm.state.value.channels.map { it.id }).contains("g21")
        assertThat(vm.state.value.hasMoreChannels).isFalse()
    }

    @Test
    fun `a non member never reads the channels`() = runTest {
        viewModel()
        detail.emit(CacheResult.Fresh(community(role = null), 0))

        io.mockk.verify(exactly = 0) { cache.channels(any(), any()) }
    }

    @Test
    fun `a cold failure is an error state and retry observes again`() = runTest {
        val onError = slot<(Throwable) -> Unit>()
        every { session.currentUserId } returns "me"
        every { cache.detail("c1", capture(onError)) } returns detail
        val vm = CommunityDetailViewModel(SavedStateHandle(mapOf("communityId" to "c1")), cache, repository, session, InMemoryCommunityAppearanceStore(), reports)

        onError.captured(RuntimeException("offline"))
        assertThat(vm.state.value.showError).isTrue()

        vm.retry()
        assertThat(vm.state.value.showError).isFalse()
        assertThat(vm.state.value.showSkeleton).isTrue()
    }

    @Test
    fun `joining is optimistic and confirmed by the server`() = runTest {
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(community(role = null), 0))
        val gate = CompletableDeferred<NetworkResult<CommunityJoinOutcome>>()
        coEvery { repository.join("c1") } coAnswers { gate.await() }

        vm.join()

        assertThat(vm.state.value.access?.isMember).isTrue()
        assertThat(vm.state.value.community?.memberCount).isEqualTo(5)
        assertThat(vm.state.value.isJoining).isTrue()

        gate.complete(NetworkResult.Success(CommunityJoinOutcome.Joined(ApiCommunityMember(id = "m", userId = "me"))))

        assertThat(vm.effects.first()).isEqualTo(CommunityDetailEffect.Joined)
        assertThat(vm.state.value.isJoining).isFalse()
        coVerify { cache.refreshDetail("c1") }
    }

    @Test
    fun `a refused join rolls the optimistic membership back`() = runTest {
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(community(role = null), 0))
        coEvery { repository.join("c1") } returns NetworkResult.Failure(ApiError("403"))

        vm.join()

        assertThat(vm.state.value.access?.isMember).isFalse()
        assertThat(vm.state.value.community?.memberCount).isEqualTo(4)
        assertThat(vm.effects.first()).isEqualTo(CommunityDetailEffect.ActionFailed)
    }

    private fun asking(role: String? = null, request: String? = null) = community(role = null).copy(
        currentUserRole = role, requiresJoinApproval = true, currentUserJoinRequest = request,
    )

    @Test
    fun `a member served by role alone can leave and is offered no join (16602)`() = runTest {
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(community(role = null).copy(currentUserRole = "member"), 0))

        assertThat(vm.state.value.access?.isMember).isTrue()
        assertThat(vm.state.value.access?.canLeave).isTrue()
        assertThat(vm.state.value.access?.canJoin).isFalse()
    }

    @Test
    fun `asking to join shows the request at once without making the reader a member (19870)`() = runTest {
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(asking(), 0))
        val gate = CompletableDeferred<NetworkResult<CommunityJoinOutcome>>()
        coEvery { repository.join("c1") } coAnswers { gate.await() }

        vm.join()

        assertThat(vm.state.value.joinRequestPending).isTrue()
        assertThat(vm.state.value.access?.isMember).isFalse()
        assertThat(vm.state.value.community?.memberCount).isEqualTo(4)

        gate.complete(NetworkResult.Success(CommunityJoinOutcome.Pending("r1")))

        assertThat(vm.state.value.joinRequestPending).isTrue()
        assertThat(vm.state.value.isJoining).isFalse()
        assertThat(vm.state.value.access?.isMember).isFalse()
        coVerify(exactly = 0) { cache.refreshList() }
    }

    @Test
    fun `a pending request served by the detail cannot be sent twice`() = runTest {
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(asking(request = "pending"), 0))

        vm.join()

        assertThat(vm.state.value.joinRequestPending).isTrue()
        coVerify(exactly = 0) { repository.join(any()) }
    }

    @Test
    fun `a server that answers pending undoes an optimistic membership`() = runTest {
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(community(role = null), 0))
        coEvery { repository.join("c1") } returns NetworkResult.Success(CommunityJoinOutcome.Pending("r1"))

        vm.join()

        assertThat(vm.state.value.joinRequestPending).isTrue()
        assertThat(vm.state.value.requiresJoinApproval).isTrue()
        assertThat(vm.state.value.access?.isMember).isFalse()
        assertThat(vm.state.value.community?.memberCount).isEqualTo(4)
    }

    @Test
    fun `a request refused within seven days is said, not retried`() = runTest {
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(asking(), 0))
        coEvery { repository.join("c1") } returns NetworkResult.Failure(ApiError("declined", code = "COMMUNITY_JOIN_COOLDOWN", httpStatus = 403))

        vm.join()

        assertThat(vm.state.value.joinRequestPending).isFalse()
        assertThat(vm.state.value.joinRefusal).isEqualTo(CommunityJoinRefusal.COOLDOWN)
        coVerify { cache.refreshDetail("c1") }
    }

    @Test
    fun `a refusal served by the detail says until when and sends nothing (19949)`() = runTest {
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(asking().copy(currentUserJoinRetryAt = "2099-11-27T12:00:00.000Z"), 0))

        vm.join()

        assertThat(vm.state.value.joinDeclinedUntil).isEqualTo(Instant.parse("2099-11-27T12:00:00Z"))
        assertThat(vm.state.value.joinRequestPending).isFalse()
        coVerify(exactly = 0) { repository.join(any()) }
    }

    @Test
    fun `the live refusal turns request sent into request declined without a reload (19949)`() = runTest {
        val vm = viewModel()
        val sent = asking(request = "pending")
        detail.emit(CacheResult.Fresh(sent, 0))
        assertThat(vm.state.value.joinRequestPending).isTrue()

        detail.emit(CacheResult.Fresh(sent.copy(currentUserJoinRequest = null, currentUserJoinRetryAt = "2099-11-27T12:00:00.000Z"), 0))

        assertThat(vm.state.value.joinRequestPending).isFalse()
        assertThat(vm.state.value.joinDeclinedUntil).isEqualTo(Instant.parse("2099-11-27T12:00:00Z"))
        coVerify(exactly = 0) { cache.refreshDetail(any()) }
    }

    @Test
    fun `a past refusal offers to ask again (19949)`() = runTest {
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(asking().copy(currentUserJoinRetryAt = "2020-01-01T00:00:00.000Z"), 0))

        assertThat(vm.state.value.joinDeclinedUntil).isNull()
        assertThat(vm.state.value.access?.canJoin).isTrue()
    }

    @Test
    fun `an accepted request turns the reader into a member and clears the notice`() = runTest {
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(asking(request = "pending"), 0))
        detail.emit(CacheResult.Fresh(asking(role = "member"), 0))

        assertThat(vm.state.value.joinRequestPending).isFalse()
        assertThat(vm.state.value.access?.isMember).isTrue()
    }

    @Test
    fun `leaving forgets the community and closes the screen`() = runTest {
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(community(role = "member"), 0))
        coEvery { repository.leave("c1") } returns NetworkResult.Success(Unit)

        vm.leave()

        assertThat(vm.effects.first()).isEqualTo(CommunityDetailEffect.Left)
        coVerify { cache.forget("c1") }
    }

    @Test
    fun `a refused leave keeps the screen and says so`() = runTest {
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(community(role = "member"), 0))
        coEvery { repository.leave("c1") } returns NetworkResult.Failure(ApiError("403"))

        vm.leave()

        assertThat(vm.effects.first()).isEqualTo(CommunityDetailEffect.ActionFailed)
        coVerify(exactly = 0) { cache.forget(any()) }
        assertThat(vm.state.value.isLeaving).isFalse()
    }

    @Test
    fun `the creator cannot join`() = runTest {
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(community(createdBy = "me"), 0))

        vm.join()

        coVerify(exactly = 0) { repository.join(any()) }
        assertThat(CommunityAppearance("6366F1", "")).isNotNull()
    }

    private fun failingViewModel(): Pair<CommunityDetailViewModel, (Throwable) -> Unit> {
        val onError = slot<(Throwable) -> Unit>()
        every { session.currentUserId } returns "me"
        every { cache.detail("c1", capture(onError)) } returns detail
        every { cache.channels("c1", any()) } returns channels
        val vm = CommunityDetailViewModel(SavedStateHandle(mapOf("communityId" to "c1")), cache, repository, session, InMemoryCommunityAppearanceStore(), reports)
        return vm to { error -> onError.captured(error) }
    }

    @Test
    fun `a 404 is a refusal that offers no retry and forgets the community`() = runTest {
        val (vm, fail) = failingViewModel()

        fail(CommunityFetchException("not found", 404))

        assertThat(vm.state.value.showError).isTrue()
        assertThat(vm.state.value.failure).isEqualTo(CommunityLoadFailure.REFUSED)
        assertThat(vm.state.value.failure?.offersRetry).isFalse()
        coVerify { cache.forget("c1") }
    }

    @Test
    fun `a 403 reads exactly like a 404, so the id never says a private community exists`() = runTest {
        val (vm, fail) = failingViewModel()

        fail(CommunityFetchException("forbidden", 403))

        assertThat(vm.state.value.failure).isEqualTo(CommunityLoadFailure.REFUSED)
        coVerify { cache.forget("c1") }
    }

    @Test
    fun `a refusal clears a cached fiche the reader may no longer read`() = runTest {
        val (vm, fail) = failingViewModel()
        detail.emit(CacheResult.Stale(community(role = "member", isPrivate = true), 0))
        assertThat(vm.state.value.community).isNotNull()

        fail(CommunityFetchException("forbidden", 403))

        assertThat(vm.state.value.community).isNull()
        assertThat(vm.state.value.access).isNull()
        assertThat(vm.state.value.showError).isTrue()
    }

    @Test
    fun `an unreachable server says check your connection and offers retry`() = runTest {
        val (vm, fail) = failingViewModel()

        fail(CommunityFetchException("offline", failure = ContentFetchFailure.NETWORK))

        assertThat(vm.state.value.failure).isEqualTo(CommunityLoadFailure.NETWORK)
        assertThat(vm.state.value.failure?.offersRetry).isTrue()
        coVerify(exactly = 0) { cache.forget(any()) }
    }

    @Test
    fun `a raw io failure is a network failure too`() = runTest {
        val (vm, fail) = failingViewModel()

        fail(java.io.IOException("offline"))

        assertThat(vm.state.value.failure).isEqualTo(CommunityLoadFailure.NETWORK)
    }

    @Test
    fun `a 500 says the problem is on our side and offers retry`() = runTest {
        val (vm, fail) = failingViewModel()

        fail(CommunityFetchException("boom", 500))

        assertThat(vm.state.value.showError).isTrue()
        assertThat(vm.state.value.failure).isEqualTo(CommunityLoadFailure.SERVER)
        assertThat(vm.state.value.failure?.offersRetry).isTrue()
    }

    @Test
    fun `a network failure behind a cached fiche keeps the fiche`() = runTest {
        val (vm, fail) = failingViewModel()
        detail.emit(CacheResult.Stale(community(role = "member"), 0))

        fail(CommunityFetchException("offline", failure = ContentFetchFailure.NETWORK))

        assertThat(vm.state.value.community).isNotNull()
        assertThat(vm.state.value.showError).isFalse()
    }

    private fun arrivingByLink(): CommunityDetailViewModel {
        every { session.currentUserId } returns "me"
        every { cache.detail("c1", any()) } returns detail
        every { cache.channels("c1", any()) } returns channels
        val handle = SavedStateHandle(mapOf("communityId" to "c1", CommunityDetailViewModel.VIA_ARG to CommunityDetailViewModel.VIA_LINK))
        return CommunityDetailViewModel(handle, cache, repository, session, InMemoryCommunityAppearanceStore(), reports)
    }

    @Test
    fun `joining from the shared address counts the entry as coming through the link (20332)`() = runTest {
        val vm = arrivingByLink()
        detail.emit(CacheResult.Fresh(community(role = null), 0))
        coEvery { repository.join("c1", true) } returns
            NetworkResult.Success(CommunityJoinOutcome.Joined(ApiCommunityMember(id = "m", userId = "me")))

        vm.join()

        coVerify(exactly = 1) { repository.join("c1", true) }
        coVerify(exactly = 0) { repository.join("c1", false) }
    }

    @Test
    fun `joining from the fiche stays a direct entry (20332)`() = runTest {
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(community(role = null), 0))
        coEvery { repository.join("c1", false) } returns
            NetworkResult.Success(CommunityJoinOutcome.Joined(ApiCommunityMember(id = "m", userId = "me")))

        vm.join()

        coVerify(exactly = 1) { repository.join("c1", false) }
        coVerify(exactly = 0) { repository.join("c1", true) }
    }

    @Test
    fun `a paused link is said before the gesture to who arrives through it (20332)`() = runTest {
        val vm = arrivingByLink()
        detail.emit(CacheResult.Fresh(community(role = null).copy(joinLinkPaused = true), 0))

        assertThat(vm.state.value.linkArrivalPaused).isTrue()
        assertThat(vm.state.value.access?.canJoin).isTrue()
    }

    @Test
    fun `a paused link says nothing to who opened the fiche directly (20332)`() = runTest {
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(community(role = null).copy(joinLinkPaused = true), 0))

        assertThat(vm.state.value.linkArrivalPaused).isFalse()
    }

    @Test
    fun `a member is never told the link is paused (20332)`() = runTest {
        val vm = arrivingByLink()
        detail.emit(CacheResult.Fresh(community(role = "member").copy(joinLinkPaused = true), 0))

        assertThat(vm.state.value.linkArrivalPaused).isFalse()
    }

    @Test
    fun `a paused link refusal rolls back and says the pause in the reader's language (20332)`() = runTest {
        val vm = arrivingByLink()
        detail.emit(CacheResult.Fresh(community(role = null), 0))
        coEvery { repository.join("c1", true) } returns
            NetworkResult.Failure(ApiError("paused", code = "COMMUNITY_LINK_PAUSED", httpStatus = 403))

        vm.join()

        assertThat(vm.state.value.access?.isMember).isFalse()
        assertThat(vm.state.value.community?.memberCount).isEqualTo(4)
        assertThat(vm.state.value.joinRefusal).isEqualTo(CommunityJoinRefusal.LINK_PAUSED)
        assertThat(vm.state.value.linkArrivalPaused).isTrue()
        coVerify { cache.refreshDetail("c1") }
    }

    @Test
    fun `signaler la communaute envoie le motif et les details, puis l'accuse (21976)`() = runTest {
        coEvery { reports.reportCommunity("c1", ReportReason.SPAM, "liens") } returns NetworkResult.Success(Unit)
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(community(role = "member"), 0))

        vm.report(ReportReason.SPAM, "liens")

        assertThat(vm.effects.first()).isEqualTo(CommunityDetailEffect.Reported)
        assertThat(vm.state.value.isReporting).isFalse()
        coVerify(exactly = 1) { reports.reportCommunity("c1", ReportReason.SPAM, "liens") }
    }

    @Test
    fun `un 404 au signalement se dit introuvable, sans dire pourquoi (21976)`() = runTest {
        coEvery { reports.reportCommunity(any(), any(), any()) } returns
            NetworkResult.Failure(ApiError("Not found", code = "NOT_FOUND", httpStatus = 404))
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(community(), 0))

        vm.report(ReportReason.OTHER, null)

        assertThat(vm.effects.first()).isEqualTo(CommunityDetailEffect.ReportUnreachable)
    }

    @Test
    fun `tout autre echec, ou l'absence de session, dit que le signalement n'est pas parti (21976)`() = runTest {
        coEvery { reports.reportCommunity(any(), any(), any()) } returnsMany listOf(
            NetworkResult.Failure(ApiError("boom", httpStatus = 500)),
            null,
        )
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(community(), 0))

        vm.report(ReportReason.SPAM, null)
        assertThat(vm.effects.first()).isEqualTo(CommunityDetailEffect.ReportFailed)
        vm.report(ReportReason.SPAM, null)
        assertThat(vm.effects.first()).isEqualTo(CommunityDetailEffect.ReportFailed)
        assertThat(vm.state.value.isReporting).isFalse()
    }

    @Test
    fun `un signalement en cours ne repart pas au second toucher (21976)`() = runTest {
        val gate = CompletableDeferred<NetworkResult<Unit>?>()
        coEvery { reports.reportCommunity(any(), any(), any()) } coAnswers { gate.await() }
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(community(), 0))

        vm.report(ReportReason.SPAM, null)
        vm.report(ReportReason.SPAM, null)
        assertThat(vm.state.value.isReporting).isTrue()
        gate.complete(NetworkResult.Success(Unit))

        coVerify(exactly = 1) { reports.reportCommunity(any(), any(), any()) }
    }

    @Test
    fun `le createur ne signale pas sa propre communaute (21976)`() = runTest {
        val vm = viewModel()
        detail.emit(CacheResult.Fresh(community(createdBy = "me"), 0))

        vm.report(ReportReason.SPAM, null)

        assertThat(vm.state.value.isReporting).isFalse()
        coVerify(exactly = 0) { reports.reportCommunity(any(), any(), any()) }
    }
}
