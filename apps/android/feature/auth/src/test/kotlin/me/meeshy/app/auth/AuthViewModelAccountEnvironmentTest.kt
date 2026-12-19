package me.meeshy.app.auth

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.auth.AccountSessions
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.auth.InMemorySavedAccountsStore
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.AuthSession
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.auth.SessionOrigin
import me.meeshy.sdk.model.auth.SavedAccount
import me.meeshy.sdk.model.auth.ServerEnvironment
import me.meeshy.sdk.net.AccountTokens
import me.meeshy.sdk.net.InMemoryServerEnvironmentStore
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.api.AuthApi
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.session.SessionTeardown
import me.meeshy.sdk.socket.RealtimeSessionCoordinator
import me.meeshy.sdk.sync.SyncSeqTracker
import org.junit.After
import org.junit.Before
import org.junit.Test

/** #21245 — toucher un compte enregistré applique SON environnement ; une session gardée reprend sans mot de passe. */
@OptIn(ExperimentalCoroutinesApi::class)
class AuthViewModelAccountEnvironmentTest {

    private val dispatcher = StandardTestDispatcher()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private val staging = SavedAccount(
        id = "s", username = "talkiedeux", displayName = null, avatarUrl = null, lastActiveAtMillis = 1L,
        serverOrigin = ServerEnvironment.STAGING.origin,
    )

    private class Device {
        val tokens = InMemoryTokenStore()
        val environment = InMemoryServerEnvironmentStore()
        val api: AuthApi = mockk<AuthApi>(relaxed = true).also {
            coEvery { it.refresh(any()) } returns ApiResponse(success = false)
        }
        val auth = AuthRepository(
            api, tokens, SessionRepository(api, tokens),
            object : SessionTeardown { override suspend fun wipe() = Unit }, SyncSeqTracker(),
        )
    }

    private fun viewModel(device: Device, accounts: InMemorySavedAccountsStore): AuthViewModel {
        val auth = device.auth
        val config = MeeshyConfig()
        return AuthViewModel(
            auth,
            mockk<RealtimeSessionCoordinator>(relaxed = true),
            accounts,
            object : CacheClock { override fun nowMillis(): Long = 5L },
            config,
            device.environment,
            accountSessions = AccountSessions(auth, accounts, device.environment, config) { 5L },
        )
    }

    @Test
    fun `un compte garde de staging se reprend depuis la production sans mot de passe`() = runTest(dispatcher) {
        val device = Device().apply { tokens.keepDormant("s", AccountTokens("jwt-s", "s-s")) }
        val vm = viewModel(device, InMemorySavedAccountsStore(listOf(staging)))
        advanceUntilIdle()

        vm.selectAccount(staging)
        advanceUntilIdle()

        assertThat(vm.state.value.selectedAccount).isNull()
        assertThat(vm.state.value.restartToApplyEnvironment).isTrue()
        assertThat(device.environment.selectedEnvironment).isEqualTo(ServerEnvironment.STAGING)
        assertThat(device.tokens.userId).isEqualTo("s")
        assertThat(device.tokens.jwt).isEqualTo("jwt-s")
        coVerify(exactly = 0) { device.api.login(any()) }
    }

    @Test
    fun `un compte de staging sans session bascule le selecteur sur son environnement avant le mot de passe`() = runTest(dispatcher) {
        val device = Device()
        val vm = viewModel(device, InMemorySavedAccountsStore(listOf(staging)))
        advanceUntilIdle()

        vm.selectAccount(staging)

        assertThat(vm.state.value.selectedEnvironment).isEqualTo(ServerEnvironment.STAGING)
        assertThat(vm.state.value.restartToApplyEnvironment).isTrue()
        assertThat(device.environment.selectedEnvironment).isEqualTo(ServerEnvironment.STAGING)
        assertThat(device.tokens.isAuthenticated).isFalse()
    }

    @Test
    fun `un compte de production sans session ouvre la saisie du mot de passe sans relancer`() = runTest(dispatcher) {
        val production = staging.copy(id = "p", username = "talkieun", serverOrigin = ServerEnvironment.PRODUCTION.origin)
        val device = Device()
        val vm = viewModel(device, InMemorySavedAccountsStore(listOf(production)))
        advanceUntilIdle()

        vm.selectAccount(production)

        assertThat(vm.state.value.selectedAccount).isEqualTo(production)
        assertThat(vm.state.value.username).isEqualTo("talkieun")
        assertThat(vm.state.value.restartToApplyEnvironment).isFalse()
    }

    @Test
    fun `un compte cree par inscription ou ouvert par lien magique entre dans la liste avec son environnement`() = runTest(dispatcher) {
        val device = Device()
        val accounts = InMemorySavedAccountsStore()
        val vm = viewModel(device, accounts)
        advanceUntilIdle()
        device.auth.adoptSession(AuthSession(MeeshyUser(id = "n", username = "nouveau"), "jwt-n", "s-n"), SessionOrigin.REGISTRATION)

        vm.onExternalSessionOpened()

        val recorded = accounts.accounts.value.single()
        assertThat(recorded.id).isEqualTo("n")
        assertThat(recorded.username).isEqualTo("nouveau")
        assertThat(recorded.serverOrigin).isEqualTo(ServerEnvironment.PRODUCTION.origin)
        assertThat(vm.state.value.isAuthenticated).isTrue()
    }
}
