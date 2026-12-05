package me.meeshy.app.contacts

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.conversation.DirectConversationOpener
import me.meeshy.sdk.conversation.DirectOpenResult
import me.meeshy.sdk.conversation.PendingComposerLaunchStore
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.composer.ComposerLaunch
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import org.junit.After
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SuggestionWriteViewModelTest {

    private val dispatcher = UnconfinedTestDispatcher()
    private val opener: DirectConversationOpener = mockk()
    private val toasts = FeedbackToastCenter()
    private val strings = object : SuggestionWriteStrings {
        override fun queued(): String = "queued"
        override fun failed(): String = "failed"
    }

    @Before
    fun setUp() {
        Dispatchers.setMain(dispatcher)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private val launches = PendingComposerLaunchStore()

    private fun viewModel() = SuggestionWriteViewModel(opener, toasts, strings, launches)

    @Test
    fun `writing to a suggested person opens the direct conversation`() = runTest(dispatcher) {
        coEvery { opener.openOrCreate("zoe") } returns DirectOpenResult.Opened("conv-1", created = true)
        val vm = viewModel()
        val opened = mutableListOf<String>()
        val collector = launch { vm.opened.toList(opened) }

        vm.write("zoe")

        assertThat(opened).containsExactly("conv-1")
        assertThat(toasts.current.value).isNull()
        collector.cancel()
    }

    @Test
    fun `a conversation queued offline says so and opens nothing`() = runTest(dispatcher) {
        coEvery { opener.openOrCreate("zoe") } returns DirectOpenResult.Queued
        val vm = viewModel()
        val opened = mutableListOf<String>()
        val collector = launch { vm.opened.toList(opened) }

        vm.write("zoe")

        assertThat(opened).isEmpty()
        assertThat(toasts.current.value?.message).isEqualTo("queued")
        assertThat(toasts.current.value?.kind).isEqualTo(FeedbackToastKind.INFO)
        collector.cancel()
    }

    @Test
    fun `a refused or failing opening shows the error and opens nothing`() = runTest(dispatcher) {
        coEvery { opener.openOrCreate("zoe") } returns DirectOpenResult.Failed
        coEvery { opener.openOrCreate("amy") } throws IllegalStateException("boom")
        val vm = viewModel()
        val opened = mutableListOf<String>()
        val collector = launch { vm.opened.toList(opened) }

        vm.write("zoe")
        assertThat(toasts.current.value?.message).isEqualTo("failed")
        assertThat(toasts.current.value?.kind).isEqualTo(FeedbackToastKind.ERROR)

        vm.write("amy")
        assertThat(opened).isEmpty()
        assertThat(toasts.current.value?.message).isEqualTo("failed")
        collector.cancel()
    }

    @Test
    fun `a blank person and a second touch during an opening are ignored`() = runTest(dispatcher) {
        val pending = CompletableDeferred<DirectOpenResult>()
        coEvery { opener.openOrCreate("zoe") } coAnswers { pending.await() }
        val vm = viewModel()

        vm.write(" ")
        vm.write("zoe")
        vm.write("zoe")
        vm.write("amy")
        pending.complete(DirectOpenResult.Failed)

        coVerify(exactly = 1) { opener.openOrCreate(any()) }
    }

    @Test
    fun `the camera of a friend row opens the conversation with its launch posted for the thread`() = runTest(dispatcher) {
        coEvery { opener.openOrCreate("zoe") } returns DirectOpenResult.Opened("conv-1", created = false)
        val vm = viewModel()
        val opened = mutableListOf<String>()
        val collector = launch { vm.opened.toList(opened) }

        vm.write("zoe", ComposerLaunch.Camera)

        assertThat(opened).containsExactly("conv-1")
        assertThat(launches.take("conv-1")).isEqualTo(ComposerLaunch.Camera)
        collector.cancel()
    }

    @Test
    fun `a plain write posts no launch`() = runTest(dispatcher) {
        coEvery { opener.openOrCreate("zoe") } returns DirectOpenResult.Opened("conv-1", created = false)
        val vm = viewModel()

        vm.write("zoe")

        assertThat(launches.take("conv-1")).isNull()
    }

    @Test
    fun `a queued open posts no launch`() = runTest(dispatcher) {
        coEvery { opener.openOrCreate("zoe") } returns DirectOpenResult.Queued
        val vm = viewModel()

        vm.write("zoe", ComposerLaunch.Attachments)

        assertThat(launches.take("conv-1")).isNull()
    }
}
