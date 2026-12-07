package me.meeshy.app.game.banner

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.game.InMemoryGameDevicePrefsStore
import me.meeshy.sdk.game.UserGameRepository
import me.meeshy.sdk.model.game.GameIntegrationParser
import me.meeshy.sdk.model.game.pages.GameDevicePrefs
import me.meeshy.sdk.session.AccountFence
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * Le jeu d'une personne, lu pour sa carte d'aperçu (vue Amis v3, K3, #22741) : le cache d'abord, la lecture servie
 * ensuite, rien sous « Jeu masqué », rien d'inventé quand le serveur refuse.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class GamePreviewViewModelTest {

    private val dispatcher = StandardTestDispatcher()

    @Before fun setUp() { Dispatchers.setMain(dispatcher) }

    @After fun tearDown() { Dispatchers.resetMain() }

    private fun response(level: Int) = GameIntegrationParser.userGame(
        """{"visible":true,"standing":{"level":$level,"tier":"lueur","prestige":0,"flame":null,"rank":"echo","division":1},"treasury":null}""",
    )

    private fun viewModel(repository: UserGameRepository, hidden: Boolean = false) =
        GamePreviewViewModel(repository, InMemoryGameDevicePrefsStore(GameDevicePrefs(hidden = hidden)), AccountFence { "me" })

    @Test
    fun `le cache se peint d'abord puis la lecture servie le remplace`() = runTest(dispatcher.scheduler) {
        val repository = mockk<UserGameRepository>()
        coEvery { repository.cached("u1") } returns response(3)
        coEvery { repository.load("u1") } returns response(4)
        val vm = viewModel(repository)

        vm.ensureLoaded("u1")
        advanceUntilIdle()

        assertThat(vm.observe("u1").first()!!.level).isEqualTo(4)
    }

    @Test
    fun `un refus servi retire le bloc, et rien ne se peint pour une autre personne`() = runTest(dispatcher.scheduler) {
        val repository = mockk<UserGameRepository>()
        coEvery { repository.cached(any()) } returns response(3)
        coEvery { repository.load("u1") } returns null
        val vm = viewModel(repository)

        vm.ensureLoaded("u1")
        advanceUntilIdle()

        assertThat(vm.observe("u1").first()).isNull()
        assertThat(vm.observe("u2").first()).isNull()
    }

    @Test
    fun `sous Jeu masque rien n'est lu ni peint`() = runTest(dispatcher.scheduler) {
        val repository = mockk<UserGameRepository>(relaxed = true)
        val vm = viewModel(repository, hidden = true)

        vm.ensureLoaded("u1")
        advanceUntilIdle()

        coVerify(exactly = 0) { repository.load(any()) }
        assertThat(vm.observe("u1").first()).isNull()
    }

    @Test
    fun `une carte ouverte deux fois ne lit qu'une fois`() = runTest(dispatcher.scheduler) {
        val repository = mockk<UserGameRepository>()
        coEvery { repository.cached("u1") } returns null
        coEvery { repository.load("u1") } returns response(2)
        val vm = viewModel(repository)

        vm.ensureLoaded("u1")
        vm.ensureLoaded("u1")
        advanceUntilIdle()

        coVerify(exactly = 1) { repository.load("u1") }
    }
}
