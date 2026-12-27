package me.meeshy.app.navigation

import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import me.meeshy.app.calls.CallTakeOverLedger
import me.meeshy.sdk.call.ActiveCallRepository
import me.meeshy.sdk.conversation.ConversationLivePatcher
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.call.ActiveCallProbe
import me.meeshy.sdk.model.call.ActiveCallSession
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #25892 — « Rejoindre » (liste et fil) sonde AVANT de naviguer, comme iOS `LiveCallJoiner.join` : seul l'appel annoncé
 * ouvre l'écran ; fini, il est dit et quitte sa ligne ; une sonde sans réponse est dite, sans écran de sonnerie.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class RejoinCallViewModelTest {

    @Before
    fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After
    fun tearDown() = Dispatchers.resetMain()

    private val activeCalls = mockk<ActiveCallRepository>()
    private val patcher = mockk<ConversationLivePatcher>(relaxed = true)
    private val toasts = FeedbackToastCenter()
    private val takeOvers = CallTakeOverLedger()

    private fun viewModel() = RejoinCallViewModel(activeCalls, patcher, toasts, takeOvers, ApplicationProvider.getApplicationContext())

    private fun answer(probe: ActiveCallProbe) = coEvery { activeCalls.probeFor("conv-1") } returns probe

    private fun live(id: String) =
        ActiveCallProbe.Live(ActiveCallSession(id = id, conversationId = "conv-1", mode = "p2p", status = "active"))

    private class Outcome {
        var opened = 0
        var ended = 0
    }

    private fun RejoinCallViewModel.tap(outcome: Outcome) =
        rejoin("call-1", "conv-1", onConfirmed = { outcome.opened++ }, onEnded = { outcome.ended++ })

    @Test
    fun `the announced call is live - the call screen opens, nothing is said`() {
        answer(live("call-1"))
        val outcome = Outcome()

        viewModel().tap(outcome)

        assertThat(outcome.opened).isEqualTo(1)
        assertThat(outcome.ended).isEqualTo(0)
        assertThat(toasts.current.value).isNull()
        coVerify(exactly = 0) { patcher.applyCallEnded(any(), any()) }
    }

    @Test
    fun `the call is over - it is said, it leaves its row and no screen opens`() {
        answer(ActiveCallProbe.Ended)
        val outcome = Outcome()

        viewModel().tap(outcome)

        assertThat(outcome.opened).isEqualTo(0)
        assertThat(outcome.ended).isEqualTo(1)
        assertThat(toasts.current.value?.message).isEqualTo("The call has ended")
        assertThat(toasts.current.value?.kind).isEqualTo(FeedbackToastKind.INFO)
        coVerify(exactly = 1) { patcher.applyCallEnded("conv-1", "call-1") }
    }

    @Test
    fun `another call took its place - the announced one is over`() {
        answer(live("call-2"))
        val outcome = Outcome()

        viewModel().tap(outcome)

        assertThat(outcome.opened).isEqualTo(0)
        assertThat(toasts.current.value?.message).isEqualTo("The call has ended")
        coVerify(exactly = 1) { patcher.applyCallEnded("conv-1", "call-1") }
    }

    @Test
    fun `the probe did not answer - an error is said, the row keeps its call`() {
        answer(ActiveCallProbe.Unreachable)
        val outcome = Outcome()

        viewModel().tap(outcome)

        assertThat(outcome.opened).isEqualTo(0)
        assertThat(outcome.ended).isEqualTo(0)
        assertThat(toasts.current.value?.message).isEqualTo("Unable to join the call")
        assertThat(toasts.current.value?.kind).isEqualTo(FeedbackToastKind.ERROR)
        coVerify(exactly = 0) { patcher.applyCallEnded(any(), any()) }
    }

    @Test
    fun `#26715 the confirmed gesture is declared before the call screen opens`() {
        answer(live("call-1"))
        var dueWhenOpening = false

        viewModel().rejoin("call-1", "conv-1", onConfirmed = { dueWhenOpening = takeOvers.consume("call-1") })

        assertThat(dueWhenOpening).isTrue()
    }

    @Test
    fun `#26715 an ended or unreachable call declares no gesture`() {
        listOf(ActiveCallProbe.Ended, ActiveCallProbe.Unreachable).forEach { probe ->
            answer(probe)

            viewModel().tap(Outcome())

            assertThat(takeOvers.consume("call-1")).isFalse()
        }
    }

    @Test
    fun `a second tap during the probe is ignored`() {
        val pending = CompletableDeferred<ActiveCallProbe>()
        coEvery { activeCalls.probeFor("conv-1") } coAnswers { pending.await() }
        val outcome = Outcome()
        val viewModel = viewModel()

        viewModel.tap(outcome)
        viewModel.tap(outcome)
        pending.complete(live("call-1"))

        assertThat(outcome.opened).isEqualTo(1)
        coVerify(exactly = 1) { activeCalls.probeFor("conv-1") }
    }
}
