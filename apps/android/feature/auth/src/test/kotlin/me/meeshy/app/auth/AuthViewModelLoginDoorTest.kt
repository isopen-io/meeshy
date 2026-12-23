package me.meeshy.app.auth

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.feature.auth.R
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.auth.InMemorySavedAccountsStore
import me.meeshy.sdk.auth.LoginHandoffs
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.model.AuthSession
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.auth.EmailCodeDispatch
import me.meeshy.sdk.model.auth.LoginOutcome
import me.meeshy.sdk.model.auth.SentEmailCode
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.InMemoryServerEnvironmentStore
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.socket.RealtimeSessionCoordinator
import org.junit.After
import org.junit.Before
import org.junit.Test

/** « Continuer » (#23997) : un bouton, et la porte se lit de la saisie — mot de passe, code par e-mail, ou rien. */
@OptIn(ExperimentalCoroutinesApi::class)
class AuthViewModelLoginDoorTest {

    private val dispatcher = StandardTestDispatcher()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private val session = AuthSession(MeeshyUser(id = "u1", username = "ada"), token = "jwt")
    private val dispatch = EmailCodeDispatch(expiresInSeconds = 600, pendingSessionToken = "pend")

    private fun repository(): AuthRepository = mockk<AuthRepository>(relaxed = true).also {
        every { it.isAuthenticated } returns false
        coEvery { it.restoreBackedUpSession() } returns null
        coEvery { it.loginOutcome(any(), any(), any()) } returns NetworkResult.Success(LoginOutcome.Authenticated(session))
        coEvery { it.requestEmailCode(any()) } returns NetworkResult.Success(dispatch)
    }

    private fun viewModel(repository: AuthRepository, handoffs: LoginHandoffs = LoginHandoffs()): AuthViewModel =
        AuthViewModel(
            repository,
            mockk<RealtimeSessionCoordinator>(relaxed = true),
            InMemorySavedAccountsStore(),
            object : CacheClock {
                override fun nowMillis(): Long = 5L
            },
            MeeshyConfig(),
            InMemoryServerEnvironmentStore(),
            handoffs,
        )

    @Test
    fun `an email alone announces the link, a username waits for its password`() = runTest(dispatcher) {
        val vm = viewModel(repository())
        assertThat(vm.state.value.canContinue).isFalse()
        assertThat(vm.state.value.continueLabelRes).isEqualTo(R.string.login_continue)

        vm.onUsernameChange("ada@meeshy.me")
        assertThat(vm.state.value.canContinue).isTrue()
        assertThat(vm.state.value.continueLabelRes).isEqualTo(R.string.login_send_email_link)

        vm.onPasswordChange("abc")
        assertThat(vm.state.value.canContinue).isFalse()
        assertThat(vm.state.value.continueLabelRes).isEqualTo(R.string.login_continue)

        vm.onUsernameChange("ada")
        vm.onPasswordChange("")
        assertThat(vm.state.value.canContinue).isFalse()
        assertThat(vm.state.value.continueLabelRes).isEqualTo(R.string.login_continue)

        vm.onPasswordChange("abcd")
        assertThat(vm.state.value.canContinue).isTrue()
    }

    @Test
    fun `a password sends the password sign-in, whatever the identifier`() = runTest(dispatcher) {
        val repository = repository()
        val vm = viewModel(repository)
        vm.onUsernameChange("ada@meeshy.me")
        vm.onPasswordChange("secret")

        vm.continueLogin()
        advanceUntilIdle()

        coVerify(exactly = 1) { repository.loginOutcome("ada@meeshy.me", "secret", any()) }
        coVerify(exactly = 0) { repository.requestEmailCode(any()) }
        assertThat(vm.state.value.isAuthenticated).isTrue()
    }

    @Test
    fun `an email without a password sends the code, hands it over and opens its waiting`() = runTest(dispatcher) {
        val repository = repository()
        val handoffs = LoginHandoffs()
        val vm = viewModel(repository, handoffs)
        vm.onUsernameChange("  ada@meeshy.me ")

        vm.continueLogin()
        advanceUntilIdle()

        coVerify(exactly = 1) { repository.requestEmailCode("ada@meeshy.me") }
        coVerify(exactly = 0) { repository.loginOutcome(any(), any(), any()) }
        assertThat(vm.effect.first()).isEqualTo(LoginEffect.OpenEmailCode)
        assertThat(handoffs.sentEmailCode.take()).isEqualTo(SentEmailCode("ada@meeshy.me", dispatch))
        assertThat(vm.state.value.isSubmitting).isFalse()
    }

    @Test
    fun `a refused code request is said and opens nothing`() = runTest(dispatcher) {
        val repository = repository()
        coEvery { repository.requestEmailCode(any()) } returns
            NetworkResult.Failure(ApiError(message = "Too many", httpStatus = 429))
        val handoffs = LoginHandoffs()
        val vm = viewModel(repository, handoffs)
        vm.onUsernameChange("ada@meeshy.me")

        vm.continueLogin()
        advanceUntilIdle()

        val state = vm.state.value
        assertThat(state.isSubmitting).isFalse()
        assertThat(state.errorRes ?: state.errorMessage).isNotNull()
        assertThat(state.offersForgotPassword).isFalse()
        assertThat(handoffs.sentEmailCode.take()).isNull()
    }

    @Test
    fun `a username or a number without a password sends nothing and says what is missing`() = runTest(dispatcher) {
        val repository = repository()
        val vm = viewModel(repository)

        listOf("ada", "+33612345678", "ada@").forEach { identifier ->
            vm.onUsernameChange(identifier)
            vm.continueLogin()
            advanceUntilIdle()

            assertThat(vm.state.value.errorRes).isEqualTo(R.string.login_door_needs_password_or_email)
        }
        coVerify(exactly = 0) { repository.loginOutcome(any(), any(), any()) }
        coVerify(exactly = 0) { repository.requestEmailCode(any()) }
    }

    @Test
    fun `the forgotten password is offered only after a refused password, and leaves with the identifier`() = runTest(dispatcher) {
        val repository = repository()
        coEvery { repository.loginOutcome(any(), any(), any()) } returns
            NetworkResult.Failure(ApiError(message = "Invalid credentials", httpStatus = 401))
        val vm = viewModel(repository)
        vm.onUsernameChange("ada")
        vm.onPasswordChange("wrong")
        assertThat(vm.state.value.offersForgotPassword).isFalse()

        vm.continueLogin()
        advanceUntilIdle()
        assertThat(vm.state.value.offersForgotPassword).isTrue()

        vm.onUsernameChange("grace")
        assertThat(vm.state.value.offersForgotPassword).isFalse()
    }

    @Test
    fun `a network failure does not offer the forgotten password`() = runTest(dispatcher) {
        val repository = repository()
        coEvery { repository.loginOutcome(any(), any(), any()) } returns
            NetworkResult.Failure(ApiError(message = "offline", code = "NETWORK"))
        val vm = viewModel(repository)
        vm.onUsernameChange("ada")
        vm.onPasswordChange("secret")

        vm.continueLogin()
        advanceUntilIdle()

        assertThat(vm.state.value.offersForgotPassword).isFalse()
    }
}
