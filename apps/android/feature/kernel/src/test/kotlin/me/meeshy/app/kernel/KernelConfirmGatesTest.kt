package me.meeshy.app.kernel

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.WindowInfo
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.google.common.truth.Truth.assertThat
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.screen.KernelSetupStep
import me.meeshy.core.kernel.vault.KernelDestroyCause
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #23850 — les deux gestes sans retour de l'écran (audit adverse) : le bouton s'éteint tant que la condition manque,
 * et un toucher sur un bouton éteint ne part pas. Un `disabledReason` seul n'éteignait rien.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelConfirmGatesTest {

    @get:Rule val compose = createComposeRule()

    private fun showDestroy(sent: MutableList<String>) {
        compose.setContent {
            MeeshyTheme { KernelDestroyConfirm(isWorking = false, problem = null, onDestroy = { sent += it; true }, onCreatePassword = {}, onClose = {}) }
        }
    }

    private fun typeWord(word: String) = compose.onAllNodes(hasSetTextAction())[0].performTextInput(word)

    private fun typePassword(password: String) = compose.onAllNodes(hasSetTextAction())[1].performTextInput(password)

    @Test
    fun `nothing typed, the Kernel is not destroyed`() {
        val sent = mutableListOf<String>()
        showDestroy(sent)

        compose.onNodeWithText("Destroy my Kernel").assertIsNotEnabled().performClick()
        compose.waitForIdle()

        assertThat(sent).isEmpty()
    }

    @Test
    fun `the password alone, a password manager's guess, does not destroy the Kernel`() {
        val sent = mutableListOf<String>()
        showDestroy(sent)

        typePassword("hunter2")
        compose.onNodeWithText("Destroy my Kernel").assertIsNotEnabled().performClick()
        compose.waitForIdle()

        assertThat(sent).isEmpty()
    }

    @Test
    fun `the word and the password together destroy it, once`() {
        val sent = mutableListOf<String>()
        showDestroy(sent)

        typeWord("delete")
        typePassword("hunter2")
        compose.onNodeWithText("Destroy my Kernel").assertIsEnabled().performClick()
        compose.waitForIdle()

        assertThat(sent).containsExactly("hunter2")
    }

    @Test
    fun `a Kernel erased for an unknown reason is not said to be erased at the person's request`() {
        compose.setContent { MeeshyTheme { KernelDestroyed(atEpochMs = 1_800_000_000_000L, cause = KernelDestroyCause.UNKNOWN, onRecreate = {}) } }

        compose.onNodeWithText("Your Kernel has been destroyed").assertExists()
        compose.onNodeWithText("at your request", substring = true).assertDoesNotExist()
        compose.onNodeWithText("failures", substring = true).assertDoesNotExist()
    }

    /** #26091 — rien ne s'efface sans mot de passe : l'écran mène à sa création, et ne redemande pas celui qui n'existe pas. */
    @Test
    fun `an account without a password is led to create one`() {
        var asked = 0
        compose.setContent {
            MeeshyTheme {
                KernelDestroyConfirm(
                    isWorking = false,
                    problem = KernelProblem.PASSWORD_NOT_SET,
                    onDestroy = { false },
                    onCreatePassword = { asked++ },
                    onClose = {},
                )
            }
        }
        typeWord("delete")
        typePassword("anything")
        compose.onNodeWithText("Destroy my Kernel").performClick()
        compose.waitForIdle()

        assertThat(compose.onAllNodesWithText("Destroy my Kernel").fetchSemanticsNodes()).isEmpty()
        compose.onNodeWithText("Create a password").performClick()
        compose.waitForIdle()
        assertThat(asked).isEqualTo(1)
    }

    @Test
    fun `an account known to have no password is led to create one without being asked for it`() {
        var asked = 0
        compose.setContent {
            MeeshyTheme {
                KernelDestroyConfirm(
                    isWorking = false,
                    problem = null,
                    onDestroy = { true },
                    onCreatePassword = { asked++ },
                    onClose = {},
                    accountHasPassword = { false },
                )
            }
        }

        assertThat(compose.onAllNodes(hasSetTextAction()).fetchSemanticsNodes()).isEmpty()
        assertThat(compose.onAllNodesWithText("Destroy my Kernel").fetchSemanticsNodes()).isEmpty()
        compose.onNodeWithText("Create a password").performClick()
        assertThat(asked).isEqualTo(1)
    }

    @Test
    fun `once the missing password is created, the destruction asks for it`() {
        var hasPassword: Boolean? = null
        val window = object : WindowInfo {
            override var isWindowFocused by mutableStateOf(true)
        }
        compose.setContent {
            CompositionLocalProvider(LocalWindowInfo provides window) {
                MeeshyTheme {
                    KernelDestroyConfirm(
                        isWorking = false,
                        problem = KernelProblem.PASSWORD_NOT_SET,
                        onDestroy = { false },
                        onCreatePassword = { window.isWindowFocused = false },
                        onClose = {},
                        accountHasPassword = { hasPassword },
                    )
                }
            }
        }
        typeWord("delete")
        typePassword("anything")
        compose.onNodeWithText("Destroy my Kernel").performClick()
        compose.onNodeWithText("Create a password").performClick()
        compose.waitForIdle()

        hasPassword = true
        window.isWindowFocused = true
        compose.waitForIdle()

        compose.onNodeWithText("Create a password").assertDoesNotExist()
        compose.onNodeWithText("has no password yet", substring = true).assertDoesNotExist()
        compose.onNodeWithText("Destroy my Kernel").assertExists()
    }

    @Test
    fun `the creation does not go on before the no-recovery consent is ticked`() {
        var accepted by mutableStateOf(false)
        var confirmed = 0
        compose.setContent {
            MeeshyTheme { KernelSetupConsent(accepted, alertAddress = null, onAccept = { accepted = it }, onContinue = { confirmed++ }) }
        }

        compose.onNodeWithText("Continue").assertIsNotEnabled().performClick()
        compose.waitForIdle()
        assertThat(confirmed).isEqualTo(0)

        compose.onNodeWithContentDescription("I understand that nobody can recover my code.").performScrollTo().performClick()
        compose.onNodeWithText("Continue").assertIsEnabled().performClick()
        compose.waitForIdle()

        assertThat(confirmed).isEqualTo(1)
    }

    @Test
    fun `a decision asked twice creates a single Kernel`() {
        val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val gateway = HostGateway()
        val vault = KernelVault(gateway, HostOpaque(), appScope)
        val created = AtomicInteger()
        vault.setup.update { flow ->
            flow.start().chooseKind(KernelCodeKind.DIGITS).continueFromKind().typed("849273").submitCode(emptyList())
                .confirm("849273").accept(true).acceptConsent()
        }
        val actions = KernelFlowActions(
            create = { code, kind -> created.incrementAndGet(); vault.create(code, kind) },
            unlock = { null },
            destroy = { false },
            createPassword = {},
            pauseElapsed = {},
            retry = {},
            leave = {},
        )
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme { KernelSetup(vault.setup, vault.state.collectAsState().value, actions) }
            }
        }

        compose.onNodeWithText("Create my Kernel").performClick()
        compose.runOnIdle { vault.setup.update { it.finishCategories() } }
        compose.waitUntil(timeoutMillis = 5_000) { vault.setup.flow.value.step == KernelSetupStep.Ready }

        assertThat(created.get()).isEqualTo(1)
        assertThat(gateway.hasVault).isTrue()
        appScope.cancel()
    }
}
