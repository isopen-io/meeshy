package me.meeshy.app.kernel

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import com.google.common.truth.Truth.assertThat
import java.io.IOException
import java.time.Instant
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * N4 (#24443), relecture de la PR #24576 — le câblage d'HÔTE de la fin de pause : l'écran compte l'échéance sur
 * l'horloge du coffre et, à zéro, rappelle le coffre, qui rejuge sur la même. Hors ligne, la relecture d'état échoue,
 * et c'est exactement là que le pavé ne revenait pas.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelPauseHostTest {

    @get:Rule val compose = createComposeRule()

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After
    fun tearDown() {
        appScope.cancel()
    }

    private fun shows(text: String) = compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    /** Un Kernel en pause pour une minute, à l'instant que [clock] dit. */
    private fun pausedScreen(clock: AtomicLong, gateway: HostGateway, failures: Int = 3): KernelViewModel {
        gateway.hasVault = true
        gateway.failures = failures
        gateway.lockedUntil = Instant.ofEpochMilli(clock.get() + PAUSE_MS).toString()
        val viewModel = KernelViewModel(gateway, HostClients(), SilentStateEvents, StillForeground, appScope, KernelClock { clock.get() }, memoryPins(), FakeKeepAccount())
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme { KernelScreen(onClose = {}, onCreatePassword = {}, viewModel = viewModel) }
            }
        }
        compose.waitUntil(timeoutMillis = 5_000) { shows("Your Kernel is paused") }
        return viewModel
    }

    @Test
    fun `when the pause ends while offline, the pad comes back`() {
        val clock = AtomicLong(START_MS)
        val gateway = HostGateway()
        val viewModel = pausedScreen(clock, gateway)

        gateway.statusFailure = IOException("offline")
        clock.addAndGet(PAUSE_MS + 1_000)

        compose.waitUntil(timeoutMillis = 10_000) { shows("Enter your Kernel code") }
        assertThat(shows("Your Kernel is paused")).isFalse()
        val phase = (viewModel.host.value as KernelHost.Ready).vault.state.value.phase
        assertThat(phase).isInstanceOf(KernelPhase.Locked::class.java)
    }

    /** #26091 — absente, jamais grisée : à la première pause, rien ne parle d'effacer. */
    @Test
    fun `at the first pause, erasing is not on screen`() {
        pausedScreen(AtomicLong(START_MS), HostGateway(), failures = 3)

        assertThat(shows(ERASE)).isFalse()
    }

    @Test
    fun `from the fifth failure, the pause offers to erase`() {
        pausedScreen(AtomicLong(START_MS), HostGateway(), failures = 5)

        assertThat(shows(ERASE)).isTrue()
    }

    private companion object {
        const val ERASE = "That wasn't me: delete everything"
        const val START_MS = 1_800_000_000_000L
        const val PAUSE_MS = 60_000L
    }
}
