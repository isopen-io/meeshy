package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.friend.ConnectionActionController
import me.meeshy.sdk.friend.FriendshipCache
import me.meeshy.sdk.friend.SuggestionsRepository
import me.meeshy.sdk.model.friend.FriendSuggestion
import me.meeshy.sdk.model.friend.FriendSuggestionStrip
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import org.junit.After
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class FriendSuggestionStripViewModelTest {

    private val dispatcher = UnconfinedTestDispatcher()

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private val suggestionsRepository: SuggestionsRepository = mockk(relaxed = true)
    private val controller: ConnectionActionController = mockk(relaxed = true)

    private fun suggested(id: String) = FriendSuggestion(id = id, username = id, displayName = id)

    private fun serving(vararg ids: String) {
        every { suggestionsRepository.suggestionsStream(any()) } returns
            flowOf(CacheResult.Fresh(ids.map { suggested(it) }, ageMillis = 0L))
    }

    private fun viewModel(cache: FriendshipCache = FriendshipCache()) =
        FriendSuggestionStripViewModel(suggestionsRepository, cache, controller)

    private fun FriendSuggestionStripViewModel.shown() = state.value.cards.map { it.suggestion.id to it.state }

    @Test
    fun `nothing is read until the list is a newcomer's`() = runTest {
        serving("zoe")

        val vm = viewModel()

        assertThat(vm.state.value.cards).isEmpty()
        verify(exactly = 0) { suggestionsRepository.suggestionsStream(any()) }
    }

    @Test
    fun `start paints the cached suggestions in the served order`() = runTest {
        serving("zoe", "amy", "mike")
        val vm = viewModel()

        vm.start()

        assertThat(vm.state.value.cards.map { it.suggestion.id }).containsExactly("zoe", "amy", "mike").inOrder()
        assertThat(vm.state.value.cards.map { it.state }.toSet()).containsExactly(FriendSuggestionStrip.CardState.Addable)
    }

    @Test
    fun `start is inert while the stream is already running`() = runTest {
        every { suggestionsRepository.suggestionsStream(any()) } returns MutableSharedFlow()
        val vm = viewModel()

        vm.start()
        vm.start()

        verify(exactly = 1) { suggestionsRepository.suggestionsStream(any()) }
    }

    @Test
    fun `a cold cache leaves the band absent rather than loading`() = runTest {
        every { suggestionsRepository.suggestionsStream(any()) } returns flowOf(CacheResult.Empty)
        val vm = viewModel()

        vm.start()

        assertThat(vm.state.value.cards).isEmpty()
    }

    @Test
    fun `adding goes through the shared controller and the card reads pending once the cache says so`() = runTest {
        serving("zoe", "amy")
        val cache = FriendshipCache()
        val vm = viewModel(cache)
        vm.start()

        vm.add("zoe")
        cache.didSendRequest("zoe", "request-1")

        verify(exactly = 1) { controller.send("zoe") }
        assertThat(vm.shown()).containsExactly(
            "zoe" to FriendSuggestionStrip.CardState.Pending,
            "amy" to FriendSuggestionStrip.CardState.Addable,
        ).inOrder()
    }

    @Test
    fun `a send that fails rolls the card back to addable`() = runTest {
        serving("zoe")
        val cache = FriendshipCache()
        val vm = viewModel(cache)
        vm.start()
        cache.didSendRequest("zoe", "request-1")

        cache.rollbackSendRequest("zoe")

        assertThat(vm.shown()).containsExactly("zoe" to FriendSuggestionStrip.CardState.Addable)
    }

    @Test
    fun `someone who became a friend leaves the band`() = runTest {
        serving("zoe", "amy")
        val cache = FriendshipCache()
        val vm = viewModel(cache)
        vm.start()

        cache.didAcceptRequest("zoe")

        assertThat(vm.state.value.cards.map { it.suggestion.id }).containsExactly("amy")
    }

    @Test
    fun `dismissing removes the card before the gateway answers`() = runTest {
        serving("zoe", "amy")
        val answer = CompletableDeferred<NetworkResult<Unit>>()
        coEvery { suggestionsRepository.dismiss("zoe") } coAnswers { answer.await() }
        val vm = viewModel()
        vm.start()

        vm.dismiss("zoe")

        assertThat(vm.state.value.cards.map { it.suggestion.id }).containsExactly("amy")
        answer.complete(NetworkResult.Success(Unit))
        assertThat(vm.state.value.cards.map { it.suggestion.id }).containsExactly("amy")
        coVerify(exactly = 1) { suggestionsRepository.dismiss("zoe") }
    }

    @Test
    fun `a refused dismiss puts the card back in its place`() = runTest {
        serving("zoe", "amy")
        coEvery { suggestionsRepository.dismiss("zoe") } returns NetworkResult.Failure(ApiError("down"))
        val vm = viewModel()
        vm.start()

        vm.dismiss("zoe")

        assertThat(vm.state.value.cards.map { it.suggestion.id }).containsExactly("zoe", "amy").inOrder()
    }

    @Test
    fun `cancelling a pending request goes through the shared controller`() = runTest {
        val vm = viewModel()

        vm.cancel("zoe")

        verify(exactly = 1) { controller.cancel("zoe") }
    }
}
