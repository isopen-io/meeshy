package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.post.PostRepository
import me.meeshy.sdk.publication.PublicationNotice
import me.meeshy.sdk.publication.PublicationOutbox
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocialSocketManager
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * **Le Feed positionné sur un post** (#21338, iOS `FeedFocusDoor`) : la carte d'un post touchée dans une conversation
 * ouvre le fil sur lui — le post entre en tête s'il n'y était pas, n'est jamais doublé, et le fil désigne la cible à
 * amener en haut. Un post introuvable le dit, sans rien déplacer.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class FeedFocusTest {

    private val dispatcher = UnconfinedTestDispatcher()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private val repository: PostRepository = mockk(relaxed = true)

    private fun post(id: String) = ApiPost(id = id, content = "Post $id")

    private fun viewModel(feed: List<ApiPost>): FeedViewModel {
        every { repository.feedStream(any(), any()) } returns flowOf(CacheResult.Fresh(feed, 0L))
        every { repository.feedHasMore } returns MutableStateFlow(true)
        every { repository.gestureRefusals } returns MutableSharedFlow()
        every { repository.cachedPost(any()) } returns null
        val socialSocket: SocialSocketManager = mockk(relaxed = true) {
            every { postCreated } returns MutableSharedFlow()
            every { postDeleted } returns MutableSharedFlow()
            every { postLiked } returns MutableSharedFlow()
            every { postUnliked } returns MutableSharedFlow()
            every { postBookmarked } returns MutableSharedFlow()
            every { commentAdded } returns MutableSharedFlow()
            every { commentDeleted } returns MutableSharedFlow()
            every { postTranslationUpdated } returns MutableSharedFlow()
            every { mediaCaptionTranslationUpdated } returns MutableSharedFlow()
            every { postReactionAdded } returns MutableSharedFlow()
            every { postReactionRemoved } returns MutableSharedFlow()
            every { reconnected } returns emptyFlow()
            every { postUpdated } returns MutableSharedFlow()
            every { postReposted } returns MutableSharedFlow()
        }
        val session: SessionRepository = mockk(relaxed = true) { every { currentUser } returns MutableStateFlow<MeeshyUser?>(null) }
        val publications: PublicationOutbox = mockk(relaxed = true) { every { notices } returns MutableSharedFlow<PublicationNotice>() }
        return FeedViewModel(repository, session, socialSocket, MeeshyConfig(), mockk(relaxed = true), mockk(relaxed = true), mockk(relaxed = true), publications)
    }

    @Test
    fun `a post already in the feed stays in place, is never doubled, and becomes the scroll target`() = runTest {
        val vm = viewModel(listOf(post("a"), post("b"), post("c")))

        vm.focus("b")

        assertThat(vm.state.value.posts.map { it.id }).containsExactly("a", "b", "c").inOrder()
        assertThat(vm.state.value.scrollTarget).isEqualTo("b")
    }

    @Test
    fun `a post missing from the feed is fetched and placed at its head`() = runTest {
        coEvery { repository.getPost("z") } returns NetworkResult.Success(post("z"))
        val vm = viewModel(listOf(post("a"), post("b")))

        vm.focus("z")

        assertThat(vm.state.value.posts.map { it.id }).containsExactly("z", "a", "b").inOrder()
        assertThat(vm.state.value.scrollTarget).isEqualTo("z")
    }

    @Test
    fun `the scroll target is consumed once`() = runTest {
        val vm = viewModel(listOf(post("a")))

        vm.focus("a")
        vm.consumeScrollTarget()

        assertThat(vm.state.value.scrollTarget).isNull()
    }

    @Test
    fun `a post that cannot be served says so and moves nothing`() = runTest {
        coEvery { repository.getPost("gone") } returns NetworkResult.Failure(ApiError("introuvable"))
        val vm = viewModel(listOf(post("a")))

        vm.focus("gone")

        assertThat(vm.state.value.posts.map { it.id }).containsExactly("a")
        assertThat(vm.state.value.scrollTarget).isNull()
        assertThat(vm.state.value.notice).isEqualTo(FeedNotice.CONTENT_UNAVAILABLE)
    }
}
