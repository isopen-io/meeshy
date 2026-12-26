package me.meeshy.app.kernel

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.vault.KernelCreateOutcome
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
 * Relecture de la PR #24478 — l'écran racine du Kernel, là où se décide ce qui reste composé quand la phase change.
 * « Détruire mon Kernel » depuis les réglages vidait le coffre (phase Open → Loading), ce qui retirait l'écran qui
 * portait la destruction et annulait la relecture d'état : sans l'écho socket, « Ouverture du Kernel » restait sans fin.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelVaultHostTest {

    @get:Rule val compose = createComposeRule()

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After
    fun tearDown() {
        appScope.cancel()
    }

    private fun openVault(gateway: HostGateway, kind: KernelCodeKind? = null, hasPassword: Boolean? = null): KernelViewModel {
        val viewModel = KernelViewModel(
            gateway, HostClients(), SilentStateEvents, StillForeground, appScope, SystemKernelClock(), memoryPins(), FakeKeepAccount(),
            password = { hasPassword },
        )
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme { KernelScreen(onClose = {}, onCreatePassword = {}, viewModel = viewModel) }
            }
        }
        compose.waitUntil(timeoutMillis = 5_000) { viewModel.host.value is KernelHost.Ready }
        val vault = (viewModel.host.value as KernelHost.Ready).vault
        assertThat(runBlocking { vault.create("246813", kind) }).isEqualTo(KernelCreateOutcome.CREATED)
        compose.waitUntil(timeoutMillis = 5_000) { vault.state.value.phase == KernelPhase.Open }
        compose.waitUntil(timeoutMillis = 5_000) { compose.onAllNodes(settingsChip).fetchSemanticsNodes().isNotEmpty() }
        return viewModel
    }

    /** Une puce du kit se dit par sa description, pas par son texte (`MeeshyChipCell` efface la sémantique du libellé). */
    private val settingsChip = hasContentDescription("Settings") and hasClickAction()

    private fun typeIn(index: Int, text: String) = compose.onAllNodes(hasSetTextAction())[index].performTextInput(text)

    @Test
    fun `destroying from the settings ends on the destroyed Kernel, with no socket echo, while the state reread is slow`() {
        val gateway = HostGateway()
        openVault(gateway)

        compose.onAllNodes(settingsChip).onFirst().performClick()
        compose.onNodeWithText("Destroy my Kernel and everything in it").performScrollTo().performClick()
        typeIn(0, "delete")
        typeIn(1, "pw")
        gateway.holdNextStatus()
        compose.onNodeWithText("Destroy my Kernel").performScrollTo().performClick()
        compose.waitUntil(timeoutMillis = 5_000) { gateway.statusHeld }
        gateway.releaseStatus()

        compose.waitUntil(timeoutMillis = 5_000) {
            compose.onAllNodesWithText("Your Kernel has been destroyed").fetchSemanticsNodes().isNotEmpty()
        }
    }

    /** #26091 — les réglages mènent à la même fenêtre que la pause : elle dit le refus, et rien ne s'efface. */
    @Test
    fun `a wrong password from the settings says so, and erases nothing`() {
        val gateway = HostGateway()
        openVault(gateway)

        compose.onAllNodes(settingsChip).onFirst().performClick()
        compose.onNodeWithText("Destroy my Kernel and everything in it").performScrollTo().performClick()
        typeIn(0, "delete")
        typeIn(1, "not it")
        compose.onNodeWithText("Destroy my Kernel").performScrollTo().performClick()

        compose.waitUntil(timeoutMillis = 5_000) {
            compose.onAllNodesWithText(WRONG_PASSWORD).fetchSemanticsNodes().isNotEmpty()
        }
        assertThat(gateway.hasVault).isTrue()
    }

    @Test
    fun `an account without a password is led to create one as soon as the destruction opens`() {
        openVault(HostGateway(), hasPassword = false)

        compose.onAllNodes(settingsChip).onFirst().performClick()
        compose.onNodeWithText("Destroy my Kernel and everything in it").performScrollTo().performClick()

        compose.waitUntil(timeoutMillis = 5_000) { compose.onAllNodesWithText("Create a password").fetchSemanticsNodes().isNotEmpty() }
        assertThat(compose.onAllNodes(hasSetTextAction()).fetchSemanticsNodes()).isEmpty()
    }

    @Test
    fun `the settings say the kind of code the gateway serves`() {
        openVault(HostGateway(), KernelCodeKind.DIGITS)

        compose.onAllNodes(settingsChip).onFirst().performClick()

        compose.waitUntil(timeoutMillis = 5_000) { compose.onAllNodesWithText("Digit code").fetchSemanticsNodes().isNotEmpty() }
    }

    @Test
    fun `closing the destroy confirmation opened from the settings returns to the settings`() {
        openVault(HostGateway())

        compose.onAllNodes(settingsChip).onFirst().performClick()
        compose.onNodeWithText("Destroy my Kernel and everything in it").performScrollTo().performClick()
        compose.onNodeWithText("Close").performScrollTo().performClick()

        compose.waitUntil(timeoutMillis = 5_000) {
            compose.onAllNodesWithText("Attempt log").fetchSemanticsNodes().isNotEmpty()
        }
    }

    @Test
    fun `a pause for interrupted openings says so on the Kernel screen, and never speaks of failed attempts`() {
        val gateway = HostGateway().apply {
            hasVault = true
            unlockRetryAt = java.time.Instant.now().plusSeconds(3_600).toString()
        }
        val viewModel = KernelViewModel(gateway, HostClients(), SilentStateEvents, StillForeground, appScope, SystemKernelClock(), memoryPins(), FakeKeepAccount())
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme { KernelScreen(onClose = {}, onCreatePassword = {}, viewModel = viewModel) }
            }
        }

        compose.waitUntil(timeoutMillis = 5_000) {
            compose.onAllNodesWithText("Several openings were interrupted. Your remaining attempts have not changed.").fetchSemanticsNodes().isNotEmpty()
        }
        assertThat(compose.onAllNodesWithText("failed attempts", substring = true).fetchSemanticsNodes()).isEmpty()
    }

    @Test
    fun `a restored screen shows the door of a Kernel created elsewhere, never the assistant above it`() {
        val gateway = HostGateway().apply { destroyedAt = "2026-12-18T10:00:00Z" }
        val viewModel = KernelViewModel(gateway, HostClients(), SilentStateEvents, StillForeground, appScope, SystemKernelClock(), memoryPins(), FakeKeepAccount())
        val restoration = StateRestorationTester(compose)
        restoration.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme { KernelScreen(onClose = {}, onCreatePassword = {}, viewModel = viewModel) }
            }
        }
        settle { shows("Create a new Kernel") }
        compose.onNodeWithText("Create a new Kernel").performScrollTo().performClick()
        settle { shows("Skip") }

        gateway.hasVault = true
        restoration.emulateSavedInstanceStateRestore()

        settle { shows("Enter your Kernel code") }
        assertThat(shows("Skip")).isFalse()
    }

    private fun shows(text: String) = compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun settle(condition: () -> Boolean) = compose.waitUntil(timeoutMillis = 5_000) {
        compose.waitForIdle()
        condition()
    }

    private companion object {
        const val WRONG_PASSWORD = "Incorrect account password."
    }
}
