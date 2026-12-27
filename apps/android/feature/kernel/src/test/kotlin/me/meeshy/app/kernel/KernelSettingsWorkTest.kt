package me.meeshy.app.kernel

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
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
 * Relecture de la PR #24478 — tant qu'un code s'enregistre (le coffre travaille), quitter la page ne doit rien couper :
 * le retour système est intercepté SANS effet (relâché, il fermerait la feuille entière), et le retour de l'en-tête
 * comme la ligne « Journal » sont éteints. Que l'enregistrement aille au bout même page quittée est prouvé au cœur
 * (`KernelVaultOutlivesScreenTest`).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelSettingsWorkTest {

    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private fun show(page: KernelSettingsPage, working: Boolean, pages: MutableList<KernelSettingsPage?>) {
        val facts = KernelSettingsFacts(
            modes = KernelCategory.entries.associateWith { KernelCategoryMode.INHERITED },
            isWorking = working,
            problem = null,
        )
        val actions = KernelSettingsActions(
            changeVaultCode = { _, _ -> true },
            setOwnCode = { _, _ -> true },
            removeOwnCode = { true },
            attempts = { KernelAttemptsRead.Rows(emptyList()) },
            requestDestroy = {},
        )
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme { KernelSettings(page, facts, actions, onPage = { pages += it }) }
            }
        }
    }

    private fun pressBack() {
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
    }

    @Test
    fun `while a code is being saved, the system back does nothing and does not close the sheet`() {
        val pages = mutableListOf<KernelSettingsPage?>()
        show(KernelSettingsPage.ChangeCode, working = true, pages)

        pressBack()

        assertThat(pages).isEmpty()
        assertThat(compose.activity.isFinishing).isFalse()
    }

    @Test
    fun `while the vault works, the header back and the journal row are off`() {
        val pages = mutableListOf<KernelSettingsPage?>()
        show(KernelSettingsPage.Main, working = true, pages)

        compose.onNodeWithContentDescription("Back").assertIsNotEnabled()
        compose.onNodeWithText("Attempt log").assertIsNotEnabled()
    }

    @Test
    fun `once nothing is in flight, the system back goes up one page`() {
        val pages = mutableListOf<KernelSettingsPage?>()
        show(KernelSettingsPage.ChangeCode, working = false, pages)

        compose.onNodeWithContentDescription("Back").assertIsEnabled()
        pressBack()

        assertThat(pages).containsExactly(KernelSettingsPage.Main)
    }
}
