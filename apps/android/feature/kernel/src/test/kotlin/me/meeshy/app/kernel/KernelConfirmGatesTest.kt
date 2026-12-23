package me.meeshy.app.kernel

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.vault.KernelProblem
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
    fun `a Kernel is not created before the no-recovery consent is ticked`() {
        var confirmed = 0
        compose.setContent { MeeshyTheme { SetupConsent(failed = false, onConfirm = { confirmed++ }, onRestart = {}) } }

        compose.onNodeWithText("Continue").assertIsNotEnabled().performClick()
        compose.waitForIdle()
        assertThat(confirmed).isEqualTo(0)

        compose.onAllNodesWithText("I understand that nobody can recover my code.").onFirst().performClick()
        compose.onNodeWithText("Continue").assertIsEnabled().performClick()
        compose.waitForIdle()

        assertThat(confirmed).isEqualTo(1)
    }

    @Test
    fun `two taps on Continue create a single Kernel`() {
        var confirmed = 0
        compose.setContent { MeeshyTheme { SetupConsent(failed = false, onConfirm = { confirmed++ }, onRestart = {}) } }

        compose.onAllNodesWithText("I understand that nobody can recover my code.").onFirst().performClick()
        compose.onNodeWithText("Continue").performClick()
        compose.onNodeWithText("Continue").performClick()
        compose.waitForIdle()

        assertThat(confirmed).isEqualTo(1)
    }
}
