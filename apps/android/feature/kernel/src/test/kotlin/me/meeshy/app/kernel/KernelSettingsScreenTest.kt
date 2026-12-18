package me.meeshy.app.kernel

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.screen.KernelSettingsPage
import me.meeshy.core.kernel.service.KernelAttemptRow
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelCategoryMode
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #24428 — N12 et N13 : l'interrupteur « code propre » d'un dossier, et le journal des tentatives. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelSettingsScreenTest {

    @get:Rule val compose = createComposeRule()

    private fun facts(own: Set<KernelCategory> = emptySet()) = KernelSettingsFacts(
        modes = KernelCategory.entries.associateWith { if (it in own) KernelCategoryMode.OWN_CODE else KernelCategoryMode.INHERITED },
        isWorking = false,
        problem = null,
    )

    private fun actions(removed: MutableList<KernelCategory> = mutableListOf(), rows: List<KernelAttemptRow> = emptyList()) =
        KernelSettingsActions(
            changeVaultCode = { true },
            setOwnCode = { _, _ -> true },
            removeOwnCode = { removed += it; true },
            attempts = { rows },
            destroy = { true },
        )

    @Test
    fun `turning on a folder's own code asks for that code before anything is sent`() {
        val pages = mutableListOf<KernelSettingsPage?>()
        val removed = mutableListOf<KernelCategory>()
        compose.setContent {
            MeeshyTheme { KernelSettings(KernelSettingsPage.Main, facts(), actions(removed), onPage = { pages += it }) }
        }

        compose.onNodeWithText("Images").performClick()
        compose.waitForIdle()

        assertThat(pages).containsExactly(KernelSettingsPage.OwnCode(KernelCategory.IMAGE))
        assertThat(removed).isEmpty()
    }

    @Test
    fun `turning off a folder's own code removes it at once, without asking a code`() {
        val pages = mutableListOf<KernelSettingsPage?>()
        val removed = mutableListOf<KernelCategory>()
        compose.setContent {
            MeeshyTheme {
                KernelSettings(KernelSettingsPage.Main, facts(own = setOf(KernelCategory.VIDEO)), actions(removed), onPage = { pages += it })
            }
        }

        compose.onNodeWithText("Videos").performClick()
        compose.waitForIdle()

        assertThat(removed).containsExactly(KernelCategory.VIDEO)
        assertThat(pages).isEmpty()
    }

    @Test
    fun `the journal shows each attempt with its place, partial IP and device`() {
        val rows = listOf(
            KernelAttemptRow(kind = "unlock", success = false, at = "2026-12-18T10:00:00Z", device = "Pixel 9", location = "Lyon", ip = "81.2.x.x"),
            KernelAttemptRow(kind = "unlock", success = true, at = "2026-12-18T10:05:00Z", device = "Pixel 9"),
        )
        compose.setContent {
            MeeshyTheme { KernelSettings(KernelSettingsPage.Journal, facts(), actions(rows = rows), onPage = {}) }
        }

        compose.waitUntil(timeoutMillis = 5_000) {
            compose.onAllNodesWithText("Lyon · 81.2.x.x · Pixel 9").fetchSemanticsNodes().isNotEmpty()
        }
        assertThat(compose.onAllNodesWithText("Pixel 9").fetchSemanticsNodes()).hasSize(1)
    }

    @Test
    fun `the settings show the four N12 entries`() {
        compose.setContent {
            MeeshyTheme { KernelSettings(KernelSettingsPage.Main, facts(), actions(), onPage = {}) }
        }

        listOf("Change the Kernel code", "Own code per category", "Attempt log", "Destroy now").forEach {
            assertThat(compose.onAllNodesWithText(it, ignoreCase = true).fetchSemanticsNodes()).isNotEmpty()
        }
    }
}
