package me.meeshy.app.settings

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.auth.AccountResume
import me.meeshy.sdk.auth.AccountSessions
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.auth.InMemorySavedAccountsStore
import me.meeshy.sdk.auth.LoginHandoffs
import me.meeshy.sdk.model.auth.AccountSwitchPlan
import me.meeshy.sdk.model.auth.SavedAccount
import me.meeshy.sdk.model.auth.ServerEnvironment
import me.meeshy.sdk.socket.RealtimeSessionCoordinator
import org.junit.After
import org.junit.Before
import org.junit.Test

/** #21245 — « Changer de compte » vers une session gardée dont le réveil échoue ne laisse jamais l'app à moitié quittée. */
@OptIn(ExperimentalCoroutinesApi::class)
class AccountSwitcherViewModelTest {

    private val dispatcher = StandardTestDispatcher()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    private val staging = SavedAccount(
        id = "s", username = "talkiedeux", displayName = null, avatarUrl = null, lastActiveAtMillis = 1L,
        serverOrigin = ServerEnvironment.STAGING.origin,
    )

    private fun switcher(outcome: AccountResume, realtime: RealtimeSessionCoordinator): AccountSwitcherViewModel {
        val sessions = mockk<AccountSessions> {
            every { plan(staging) } returns AccountSwitchPlan.Resume(origin = staging.serverOrigin!!, changesServer = true)
            coEvery { resume(staging) } returns outcome
        }
        val auth = mockk<AuthRepository> {
            every { activeUserId } returns "p1"
            every { accountsKeepingASession(any()) } returns setOf("s")
        }
        return AccountSwitcherViewModel(sessions, InMemorySavedAccountsStore(listOf(staging)), auth, LoginHandoffs(), realtime)
    }

    @Test
    fun `un reveil manque qui rend la main au compte quitte relance l'app sur lui`() = runTest(dispatcher) {
        val realtime = mockk<RealtimeSessionCoordinator>(relaxed = true)
        val vm = switcher(AccountResume.RETURNED, realtime)

        vm.effects.test {
            vm.choose(staging)
            assertThat(awaitItem()).isEqualTo(AccountSwitcherEffect.Relaunch)
        }
        verify { realtime.onAuthenticatedChanged(false) }
    }

    @Test
    fun `un reveil manque sans compte a reveiller presente la connexion, temps reel coupe`() = runTest(dispatcher) {
        val realtime = mockk<RealtimeSessionCoordinator>(relaxed = true)
        val vm = switcher(AccountResume.SIGNED_OUT, realtime)

        vm.effects.test {
            vm.choose(staging)
            assertThat(awaitItem()).isEqualTo(AccountSwitcherEffect.OpenSignIn)
        }
        verify { realtime.onAuthenticatedChanged(false) }
    }
}
