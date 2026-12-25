package me.meeshy.app.kernel

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #23915 — le pavé à chiffres de la création ne devient pas un champ alphanumérique au détour d'un toucher. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelSetupCodeTest {

    @get:Rule val compose = createComposeRule()

    @Test
    fun `the creation pad does not switch to letters`() {
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme { KernelSetup(onCreate = { KernelCreateOutcome.FAILED }, onClose = {}) }
            }
        }

        compose.onNodeWithText("Create my Kernel").performClick()
        compose.waitForIdle()

        compose.onNodeWithText("Create your code").assertExists()
        assertThat(compose.onAllNodesWithText("Alphanumeric code").fetchSemanticsNodes()).isEmpty()
    }
}
