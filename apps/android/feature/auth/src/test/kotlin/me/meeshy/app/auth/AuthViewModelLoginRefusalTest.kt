package me.meeshy.app.auth

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.feature.auth.R
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.auth.InMemorySavedAccountsStore
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.InMemoryServerEnvironmentStore
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.socket.RealtimeSessionCoordinator
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * #25978, #25979 — décision porteur #25369 : garder l'aide. Un compte verrouillé dit à partir de quand réessayer, un
 * compte sans mot de passe ne marque pas le mot de passe comme faux et mène au lien de connexion en un geste.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class AuthViewModelLoginRefusalTest {

    private val dispatcher = StandardTestDispatcher()
    private val now = 1_797_930_000_000L

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private fun refusing(error: ApiError): AuthRepository = mockk<AuthRepository>(relaxed = true).also {
        every { it.isAuthenticated } returns false
        coEvery { it.restoreBackedUpSession() } returns null
        coEvery { it.loginOutcome(any(), any(), any()) } returns NetworkResult.Failure(error)
    }

    private fun viewModel(repository: AuthRepository): AuthViewModel =
        AuthViewModel(
            repository,
            mockk<RealtimeSessionCoordinator>(relaxed = true),
            InMemorySavedAccountsStore(),
            object : CacheClock {
                override fun nowMillis(): Long = now
            },
            MeeshyConfig(),
            InMemoryServerEnvironmentStore(),
        )

    private suspend fun AuthViewModel.signIn(identifier: String) {
        onUsernameChange(identifier)
        onPasswordChange("motdepasse1")
        continueLogin()
    }

    @Test
    fun `a locked account says when to try again, never the raw gateway sentence`() = runTest(dispatcher) {
        val vm = viewModel(
            refusing(
                ApiError(
                    message = "Compte verrouillé jusqu'à 22/12/2026 15:30:00",
                    code = "USER_LOCKED",
                    httpStatus = 423,
                    lockedUntilEpochMillis = now + 5_400_000L,
                ),
            ),
        )
        vm.signIn("ada")
        advanceUntilIdle()

        val state = vm.state.value
        assertThat(state.errorRes).isEqualTo(R.string.login_error_locked_until)
        assertThat(state.errorArg).isNotEmpty()
        assertThat(state.errorMessage).isNull()
        assertThat(state.offersForgotPassword).isFalse()
    }

    @Test
    fun `a lock without its end keeps the help text`() = runTest(dispatcher) {
        val vm = viewModel(refusing(ApiError(message = "Compte verrouillé", code = "USER_LOCKED", httpStatus = 423)))
        vm.signIn("ada")
        advanceUntilIdle()

        assertThat(vm.state.value.errorRes).isEqualTo(R.string.login_error_locked)
        assertThat(vm.state.value.errorArg).isNull()
        assertThat(vm.state.value.errorMessage).isNull()
    }

    @Test
    fun `an account without password clears the field and offers the sign-in link in one gesture`() = runTest(dispatcher) {
        val vm = viewModel(
            refusing(ApiError(message = "connectez-vous par lien magique", code = "PASSWORD_NOT_SET", httpStatus = 401)),
        )
        vm.signIn("ada@meeshy.me")
        advanceUntilIdle()

        val state = vm.state.value
        assertThat(state.errorRes).isEqualTo(R.string.login_error_password_not_set)
        assertThat(state.errorMessage).isNull()
        assertThat(state.offersForgotPassword).isFalse()
        assertThat(state.password).isEmpty()
        assertThat(state.continueLabelRes).isEqualTo(R.string.login_send_email_link)
        assertThat(state.canContinue).isTrue()
    }

    @Test
    fun `a wrong password keeps its marking`() = runTest(dispatcher) {
        val vm = viewModel(
            refusing(ApiError(message = "Identifiants invalides", code = "INVALID_CREDENTIALS", httpStatus = 401)),
        )
        vm.signIn("ada")
        advanceUntilIdle()

        assertThat(vm.state.value.offersForgotPassword).isTrue()
        assertThat(vm.state.value.errorMessage).isEqualTo("Identifiants invalides")
    }
}
