package me.meeshy.app.kernel

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import me.meeshy.core.kernel.vault.KernelDoorState
import me.meeshy.core.kernel.vault.KernelUnlockOutcome
import me.meeshy.core.kernel.vault.KernelVaultDoor
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kernel.LocalKernelKeep
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #26436 — le coffre au-dessus du pavé dit où en est l'ouverture, et laisse au pavé toute sa place. */
@RunWith(RobolectricTestRunner::class)
class KernelVaultDoorViewTest {

    @get:Rule val compose = createComposeRule()

    private var door by mutableStateOf(KernelDoorState(KernelVaultDoor.Opening(1f)))

    private fun show() {
        val answer = CompletableDeferred<KernelUnlockOutcome>()
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme {
                    KernelUnlockGate(
                        info = NO_FAILURE, statusReads = 0, isWorking = false, createdWhileLeaving = false, creationUnconfirmed = false,
                        onUnlock = { answer.await() }, onCancel = {}, door = door,
                    )
                }
            }
        }
    }

    @Test
    @Config(sdk = [34], qualifiers = "en-w400dp-h900dp")
    fun `a door left open by the previous opening is closed above a new code, then follows this one`() {
        show()
        compose.onNodeWithContentDescription("Vault closed").assertIsDisplayed()

        door = KernelDoorState(KernelVaultDoor.Checking)
        repeat(6) { compose.onNodeWithContentDescription("5").performClick() }
        compose.waitUntil(5_000) { compose.onAllNodes(hasContentDescription("Vault closed, checking your code")).fetchSemanticsNodes().isNotEmpty() }

        door = KernelDoorState(KernelVaultDoor.Ajar)
        compose.onNodeWithContentDescription("Code accepted, the vault is opening").assertIsDisplayed()
    }

    @Test
    @Config(sdk = [34], qualifiers = "en-w360dp-h560dp")
    fun `without room, the pad stays alone`() {
        show()
        compose.onNodeWithContentDescription("Vault closed").assertDoesNotExist()
        compose.onNodeWithContentDescription("5").assertExists()
    }

    @Test
    @Config(sdk = [34])
    fun `messages, posts and communities take their place in the vault once the server keeps them, never in an empty one`() {
        val keeping = KeptServing(false)
        var filled by mutableStateOf(4)
        compose.setContent {
            CompositionLocalProvider(LocalKernelKeep provides keeping) { Box { KernelVaultArt(160.dp, filled = filled) { 1f } } }
        }
        val drawn = { KernelKeptFolder.entries.filter { compose.onAllNodesWithTag(kernelKeptDiscTag(it)).fetchSemanticsNodes().isNotEmpty() } }
        assertThat(drawn()).isEmpty()

        keeping.servesKept.value = true
        compose.waitForIdle()
        assertThat(drawn()).containsExactlyElementsIn(KernelKeptFolder.entries)

        filled = 0
        compose.waitForIdle()
        assertThat(drawn()).isEmpty()
    }
}
