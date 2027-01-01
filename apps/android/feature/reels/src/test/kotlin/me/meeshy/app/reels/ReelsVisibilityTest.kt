package me.meeshy.app.reels

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.app.feed.publicationVisibilityMessage
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostMedia
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.PrivacyPreferences
import me.meeshy.sdk.model.PublicationVisibilityModeration.Reason
import me.meeshy.sdk.model.StoryVisibility
import me.meeshy.sdk.model.SocketPostBookmarkedData
import me.meeshy.sdk.model.SocketPostDeletedData
import me.meeshy.sdk.model.SocketPostLikedData
import me.meeshy.sdk.model.SocketPostUnlikedData
import me.meeshy.sdk.model.SocketPostUpdatedData
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.PostApi
import me.meeshy.sdk.net.api.PostGestureReceipt
import me.meeshy.sdk.post.PostModerationRepository
import me.meeshy.sdk.post.PostPage
import me.meeshy.sdk.post.PostRepository
import me.meeshy.sdk.privacy.InMemoryPrivacyPreferencesStore
import me.meeshy.sdk.report.ReportRepository
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocialSocketManager
import org.junit.After
import org.junit.Before
import org.junit.Test

/** #26974 — la modération change l'audience du réel d'un autre : optimiste, puis confirmée ou remise. */
@OptIn(ExperimentalCoroutinesApi::class)
class ReelsVisibilityTest {

    @Before fun setUp() { Dispatchers.setMain(UnconfinedTestDispatcher()) }
    @After fun tearDown() { Dispatchers.resetMain() }

    private val repository: PostRepository = mockk(relaxed = true)
    private val session: SessionRepository = mockk(relaxed = true)
    private val socialSocket: SocialSocketManager = mockk(relaxed = true)
    private val api: PostApi = mockk()
    private val postUpdated = MutableSharedFlow<SocketPostUpdatedData>(extraBufferCapacity = 8)
    private val clock = object : CacheClock {
        override fun nowMillis(): Long = 0L
    }

    private fun reel(id: String) = ApiPost(
        id = id,
        type = "REEL",
        visibility = "PUBLIC",
        author = ApiAuthor(id = "other", username = "other"),
        media = listOf(ApiPostMedia(id = "m-$id", mimeType = "video/mp4", fileUrl = "https://cdn.test/$id.mp4")),
    )

    private fun viewModel(): ReelsViewModel {
        every { session.currentUserId } returns "me"
        every { session.currentUser } returns MutableStateFlow(null)
        every { socialSocket.postLiked } returns MutableSharedFlow<SocketPostLikedData>()
        every { socialSocket.postUnliked } returns MutableSharedFlow<SocketPostUnlikedData>()
        every { socialSocket.postBookmarked } returns MutableSharedFlow<SocketPostBookmarkedData>()
        every { socialSocket.postDeleted } returns MutableSharedFlow<SocketPostDeletedData>()
        every { socialSocket.postUpdated } returns postUpdated
        every { repository.feedCacheSnapshot } returns null
        coEvery { repository.getReelsPage(any(), any(), any()) } returns
            NetworkResult.Success(PostPage(posts = listOf(reel("r1"), reel("r2")), nextCursor = null, hasMore = false))
        val reportRepository: ReportRepository = mockk(relaxed = true)
        return ReelsViewModel(
            repository, session, socialSocket, MeeshyConfig(), clock,
            InMemoryPrivacyPreferencesStore(PrivacyPreferences()), reportRepository,
            moderation = PostModerationRepository(api),
        ).also { it.load() }
    }

    private val refused = ApiResponse<PostGestureReceipt>(success = false, error = "no", code = "MODERATION_OUTRANKED")

    private fun ReelsViewModel.ids() = state.value.reels.map { it.id }

    @Test
    fun `made private, the reel leaves the pager before the answer and the kept feed after it`() = runTest {
        val answer = CompletableDeferred<ApiResponse<PostGestureReceipt>>()
        coEvery { api.applyPostGesture("r1", any()) } coAnswers { answer.await() }
        val vm = viewModel()
        val reason = Reason.Accepted("spam")

        vm.changeVisibility("r1", StoryVisibility.PRIVATE, reason)
        assertThat(vm.ids()).containsExactly("r2")
        coVerify(exactly = 0) { repository.applyDeletion(any()) }

        answer.complete(ApiResponse(success = true, data = PostGestureReceipt("r1", "PRIVATE")))
        coVerify(exactly = 1) { repository.applyDeletion("r1") }
        assertThat(vm.toasts.first().messageRes).isEqualTo(publicationVisibilityMessage(reason, applied = true))
    }

    @Test
    fun `a refusal puts the reel back at its place and says so`() = runTest {
        coEvery { api.applyPostGesture("r1", any()) } returns refused
        val vm = viewModel()

        vm.changeVisibility("r1", StoryVisibility.PRIVATE, Reason.Accepted(null))

        assertThat(vm.ids()).containsExactly("r1", "r2").inOrder()
        assertThat(vm.toasts.first().messageRes).isEqualTo(publicationVisibilityMessage(Reason.Accepted(null), applied = false))
    }

    @Test
    fun `a narrower level keeps the reel and becomes its visibility`() = runTest {
        coEvery { api.applyPostGesture("r1", any()) } returns ApiResponse(success = true, data = PostGestureReceipt("r1", "CLOSE"))
        val vm = viewModel()
        val reel = vm.state.value.reels.first()
        assertThat(vm.visibility(reel)).isEqualTo("PUBLIC")

        vm.changeVisibility("r1", StoryVisibility.CLOSE, Reason.Accepted("spam"))

        assertThat(vm.ids()).containsExactly("r1", "r2").inOrder()
        assertThat(vm.visibility(reel)).isEqualTo("CLOSE")
    }
}
