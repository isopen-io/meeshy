package me.meeshy.app.kernel

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.unit.LayoutDirection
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

/**
 * Relecture de la PR #24478, tour 2 — une page du Kernel qui s'enfonce entre par le côté où l'on LIT ensuite : par la
 * droite en français, par la gauche en arabe. Le glissement absolu la faisait entrer par la droite dans les deux.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w360dp-h800dp")
class KernelPageMotionTest {

    @get:Rule val compose = createComposeRule()

    private val facts = KernelSettingsFacts(
        modes = KernelCategory.entries.associateWith { KernelCategoryMode.INHERITED },
        isWorking = false,
        problem = null,
    )

    private val actions = KernelSettingsActions(
        changeVaultCode = { _, _ -> true },
        setOwnCode = { _, _ -> true },
        removeOwnCode = { true },
        attempts = { KernelAttemptsRead.Rows(emptyList()) },
        requestDestroy = {},
    )

    private fun keyX(): Float = compose.onNodeWithContentDescription("5").fetchSemanticsNode().positionInRoot.x

    /** Où est le pavé du nouveau code au début de son entrée, par rapport à sa place de repos : > 0 à droite, < 0 à gauche. */
    private fun entryDrift(direction: LayoutDirection): Float {
        var page by mutableStateOf<KernelSettingsPage>(KernelSettingsPage.Main)
        compose.setContent {
            CompositionLocalProvider(LocalLayoutDirection provides direction, LocalReduceMotion provides false) {
                MeeshyTheme { KernelSettings(page, facts, actions, onPage = {}) }
            }
        }
        compose.waitForIdle()

        compose.mainClock.autoAdvance = false
        page = KernelSettingsPage.ChangeCode
        Snapshot.sendApplyNotifications()
        compose.mainClock.advanceTimeBy(ENTERING_MILLIS)
        val entering = keyX()
        compose.mainClock.advanceTimeBy(SETTLED_MILLIS)
        val settled = keyX()
        compose.mainClock.autoAdvance = true

        return entering - settled
    }

    @Test
    fun `a deeper page enters from the right when the language reads left to right`() {
        assertThat(entryDrift(LayoutDirection.Ltr)).isGreaterThan(0f)
    }

    @Test
    fun `a deeper page enters from the left when the language reads right to left`() {
        assertThat(entryDrift(LayoutDirection.Rtl)).isLessThan(0f)
    }

    private companion object {
        const val ENTERING_MILLIS = 48L
        const val SETTLED_MILLIS = 3_000L
    }
}
