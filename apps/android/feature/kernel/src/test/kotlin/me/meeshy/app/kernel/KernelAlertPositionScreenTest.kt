package me.meeshy.app.kernel

import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.core.app.ActivityOptionsCompat
import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.screen.KernelSettingsPage
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelCategoryMode
import me.meeshy.core.kernel.vault.KernelAttemptsRead
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #22777 — « Position dans les alertes » : l'autorisation se demande à l'activation, et son refus se dit. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelAlertPositionScreenTest {

    @get:Rule val compose = createComposeRule()

    private var asked = 0
    private val changes = mutableListOf<Boolean>()

    private fun registry(grants: Boolean) = object : ActivityResultRegistryOwner {
        override val activityResultRegistry = object : ActivityResultRegistry() {
            override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
                asked += 1
                @Suppress("UNCHECKED_CAST")
                dispatchResult(requestCode, (input as Array<String>).associateWith { grants } as O)
            }
        }
    }

    private fun settings(served: Boolean?, grants: Boolean) = compose.setContent {
        var enabled by remember { mutableStateOf(served) }
        val facts = KernelSettingsFacts(
            modes = KernelCategory.entries.associateWith { KernelCategoryMode.INHERITED }, isWorking = false, problem = null, alertPosition = enabled,
        )
        val actions = KernelSettingsActions(
            changeVaultCode = { _, _ -> true }, setOwnCode = { _, _ -> true }, removeOwnCode = { true },
            attempts = { KernelAttemptsRead.Rows(emptyList()) }, requestDestroy = {},
            setAlertPosition = { changes += it; enabled = it; true },
        )
        CompositionLocalProvider(LocalReduceMotion provides true, LocalActivityResultRegistryOwner provides registry(grants)) {
            MeeshyTheme { KernelSettings(KernelSettingsPage.Main, facts, actions, onPage = {}) }
        }
    }

    private fun shows(text: String) = compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun toggle() {
        compose.onNodeWithText(TITLE).performScrollTo().performClick()
        compose.waitForIdle()
    }

    @Test
    fun `an older gateway does not offer it`() {
        settings(served = null, grants = true)
        assertThat(shows(TITLE)).isFalse()
    }

    @Test
    fun `nothing is asked until it is turned on`() {
        settings(served = false, grants = true)
        assertThat(asked).isEqualTo(0)

        toggle()

        assertThat(asked).isEqualTo(1)
        assertThat(changes).containsExactly(true)
        assertThat(shows(DENIED)).isFalse()
    }

    @Test
    fun `refused, it stays off and says so`() {
        settings(served = false, grants = false)
        toggle()
        assertThat(changes).isEmpty()
        assertThat(shows(DENIED)).isTrue()
    }

    @Test
    fun `turning it off asks for nothing`() {
        settings(served = true, grants = false)
        toggle()
        assertThat(asked).isEqualTo(0)
        assertThat(changes).containsExactly(false)
    }

    private companion object {
        const val TITLE = "Location in alerts"
        const val DENIED = "Location not allowed"
    }
}
