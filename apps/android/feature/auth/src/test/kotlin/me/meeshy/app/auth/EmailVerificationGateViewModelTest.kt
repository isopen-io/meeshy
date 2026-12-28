package me.meeshy.app.auth

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.auth.EmailVerificationGateController
import me.meeshy.sdk.game.OnboardingPresence
import me.meeshy.sdk.model.AuthSession
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.auth.LoginOutcome
import me.meeshy.sdk.net.EmailGateReason
import me.meeshy.sdk.net.EmailVerificationGateRegistry
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.session.SessionRepository
import org.junit.After
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class EmailVerificationGateViewModelTest {

    private val dispatcher = StandardTestDispatcher()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private val alice = MeeshyUser(id = "u1", username = "alice", email = "a@mail.com")

    private fun controller(): EmailVerificationGateController {
        val sessions = mockk<SessionRepository>()
        every { sessions.currentUser } returns MutableStateFlow(alice)
        return EmailVerificationGateController(sessions, EmailVerificationGateRegistry(), OnboardingPresence())
    }

    @Test
    fun `la session que rend la preuve d'adresse est refermee cote passerelle et le verdict rendu`() = runTest(dispatcher) {
        val proof = AuthSession(alice, token = "proof-jwt", sessionToken = "proof-session")
        val repository = mockk<AuthRepository>(relaxed = true)
        coEvery { repository.resendEmailVerification(any()) } returns NetworkResult.Success(Unit)
        coEvery { repository.confirmEmail(any()) } returns NetworkResult.Success(LoginOutcome.Authenticated(proof))
        val gate = controller()
        var verdict: Boolean? = null
        launch { verdict = gate.verifyEmail(EmailGateReason.PUBLISH) }
        advanceUntilIdle()
        val viewModel = EmailVerificationGateViewModel(repository, gate)

        viewModel.begin(gate.request.value!!)
        advanceUntilIdle()
        viewModel.onCodeChange("123456")
        viewModel.verify()
        advanceUntilIdle()

        coVerify(exactly = 1) { repository.closeProvenServerSession("proof-jwt", "proof-session") }
        assertThat(verdict).isTrue()
    }

    private fun TestScope.proveTheAddressOf(
        account: AccountProvingItsEmail,
        thenOnTheSheet: (EmailVerificationGateViewModel) -> Unit = {},
    ): Boolean? {
        val gate = EmailVerificationGateController(account.session, EmailVerificationGateRegistry(), OnboardingPresence())
        var verdict: Boolean? = null
        launch { verdict = gate.verifyEmail(EmailGateReason.PUBLISH) }
        advanceUntilIdle()
        val viewModel = EmailVerificationGateViewModel(account.repository, gate)
        viewModel.begin(gate.request.value!!)
        advanceUntilIdle()
        viewModel.onCodeChange("123456")
        viewModel.verify()
        advanceUntilIdle()
        thenOnTheSheet(viewModel)
        advanceUntilIdle()
        return verdict
    }

    @Test
    fun `une adresse prouvee dans la minute d'une lecture du compte le fait relire et parait prouvee`() = runTest(dispatcher) {
        val account = AccountProvingItsEmail()
        account.repository.restoreSession()
        assertThat(account.servedAsProven).isFalse()

        val verdict = proveTheAddressOf(account)

        assertThat(verdict).isTrue()
        assertThat(account.reads).isEqualTo(2)
        assertThat(account.servedAsProven).isTrue()
    }

    @Test
    fun `fermer la feuille pendant la relecture du compte garde l'action debloquee par la preuve`() = runTest(dispatcher) {
        val account = AccountProvingItsEmail()
        account.repository.restoreSession()
        val answer = CompletableDeferred<Unit>()
        account.readsAnswerOn = answer

        val verdict = proveTheAddressOf(account) { sheet ->
            assertThat(sheet.state.value.isSubmitting).isFalse()
            sheet.later()
        }

        assertThat(verdict).isTrue()
        assertThat(account.servedAsProven).isFalse()

        answer.complete(Unit)
        advanceUntilIdle()

        assertThat(account.reads).isEqualTo(2)
        assertThat(account.servedAsProven).isTrue()
    }

    @Test
    fun `une relecture en panne apres la preuve rend quand meme le verdict et l'ouverture suivante relit`() = runTest(dispatcher) {
        val account = AccountProvingItsEmail()
        account.repository.restoreSession()
        account.readsFail = true

        val verdict = proveTheAddressOf(account)
        assertThat(verdict).isTrue()
        assertThat(account.servedAsProven).isFalse()

        account.readsFail = false
        account.repository.restoreSession()

        assertThat(account.reads).isEqualTo(3)
        assertThat(account.servedAsProven).isTrue()
    }
}
