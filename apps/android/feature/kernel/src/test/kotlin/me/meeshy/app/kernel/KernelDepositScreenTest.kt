package me.meeshy.app.kernel

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.KernelManifest
import me.meeshy.core.kernel.screen.KernelSettingsPage
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelCategoryMode
import me.meeshy.core.kernel.service.KernelItemRow
import me.meeshy.core.kernel.vault.KernelAttemptsRead
import me.meeshy.core.kernel.vault.KernelEntry
import me.meeshy.core.kernel.vault.KernelLibraryState
import me.meeshy.core.kernel.vault.KernelLockInfo
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #25158 : le réglage « Demander le code à chaque ajout », la mention « Ajouté sans code » et le retrait des ajouts illisibles. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelDepositScreenTest {

    @get:Rule val compose = createComposeRule()

    private fun row(id: String, origin: String? = "deposit") = KernelItemRow(
        id = id, clientItemId = "client-$id", category = KernelCategory.DOCUMENT, cipherSize = 1, partCount = 1,
        encryptedManifest = "manifest", createdAt = "2026-12-24T10:00:00Z", origin = origin,
    )

    private fun entry(origin: String?) = KernelEntry("k1", row("k1", origin), KernelManifest("note.bin", "application/octet-stream", 1))

    private fun shows(text: String) = compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun settings(codeOnAdd: Boolean?, change: suspend (Boolean) -> Boolean = { true }) {
        compose.setContent {
            var served by remember { mutableStateOf(codeOnAdd) }
            val facts = KernelSettingsFacts(
                modes = KernelCategory.entries.associateWith { KernelCategoryMode.INHERITED },
                isWorking = false,
                problem = KernelProblem.UNAVAILABLE,
                codeOnAdd = served,
            )
            val actions = KernelSettingsActions(
                changeVaultCode = { _, _ -> true },
                setOwnCode = { _, _ -> true },
                removeOwnCode = { true },
                attempts = { KernelAttemptsRead.Rows(emptyList()) },
                requestDestroy = {},
                setCodeOnAdd = { asked -> change(asked).also { if (it) served = asked } },
            )
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme { KernelSettings(KernelSettingsPage.Main, facts, actions, onPage = {}) }
            }
        }
    }

    @Test
    fun `the setting is absent when the gateway cannot keep without a code`() {
        settings(codeOnAdd = null)

        assertThat(shows("Ask for the code on every add")).isFalse()
        assertThat(shows("Change the Kernel code")).isTrue()
    }

    @Test
    fun `each touch asks for the other state`() {
        val asked = mutableListOf<Boolean>()
        settings(codeOnAdd = false) { asked += it; true }

        repeat(2) {
            compose.onNodeWithText("Ask for the code on every add").performClick()
            compose.waitForIdle()
        }

        assertThat(asked).containsExactly(true, false).inOrder()
        assertThat(shows("My Kernel is not available right now.")).isFalse()
    }

    @Test
    fun `a refused change keeps the real state and may be asked again`() {
        val asked = mutableListOf<Boolean>()
        settings(codeOnAdd = false) { asked += it; false }

        repeat(2) {
            compose.onNodeWithText("Ask for the code on every add").performClick()
            compose.waitForIdle()
        }

        assertThat(asked).containsExactly(true, true)
        assertThat(shows("My Kernel is not available right now.")).isTrue()
    }

    @Test
    fun `an item added without the code says so in its details`() {
        compose.setContent { MeeshyTheme { KernelViewer(entry("deposit"), read = { _, _ -> null }, onClose = {}) } }

        compose.onNodeWithText("Added without the code").assertExists()
    }

    @Test
    fun `an item added with the code says nothing`() {
        compose.setContent { MeeshyTheme { KernelViewer(entry(null), read = { _, _ -> null }, onClose = {}) } }

        assertThat(shows("Added without the code")).isFalse()
    }

    /** L'accueil ouvert sur Documents, où deux ajouts ne s'ouvrent pas. */
    private fun documents(discardable: Set<KernelCategory>, discarded: MutableList<KernelCategory> = mutableListOf(), succeeds: Boolean = true) {
        val facts = KernelHomeFacts(
            library = KernelLibraryState(
                entries = KernelCategory.entries.associateWith { emptyList() },
                unreadable = mapOf(KernelCategory.DOCUMENT to listOf(row("k1"), row("k2"))),
            ),
            readable = KernelCategory.entries.toSet(),
            recentFolders = emptyList(),
            decodeKey = "",
            folderCode = KernelFolderFacts(lockInfo = KernelLockInfo(failures = 0, attemptsBeforeNextConsequence = 3, nextConsequenceIsDestroy = false, nextPauseMs = 0, nextFailureDestroys = false), statusReads = 1),
            isWorking = false,
            discardable = discardable,
        )
        val actions = KernelHomeActions(
            decodeEverything = {},
            read = { _, _ -> null },
            unlockCategory = { _, _ -> null },
            delete = {},
            categoryEntered = {},
            categoryLeft = {},
            openSettings = {},
            exit = {},
            discardUnreadable = { discarded += it; succeeds },
        )
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme { KernelHome(facts, remember { KernelThumbnails() }, actions) }
            }
        }
        compose.onAllNodes(hasContentDescription("Documents") and hasClickAction()).onFirst().performClick()
        compose.waitForIdle()
    }

    @Test
    fun `unreadable additions are shown and removed in one gesture for the whole folder`() {
        val discarded = mutableListOf<KernelCategory>()
        documents(discardable = setOf(KernelCategory.DOCUMENT), discarded = discarded)

        compose.onNodeWithText("Unreadable addition · 2").assertExists()
        assertThat(shows("Nothing here yet")).isFalse()
        compose.onNodeWithText("Remove unreadable additions").performClick()

        assertThat(discarded).containsExactly(KernelCategory.DOCUMENT)
    }

    @Test
    fun `a removal that could not reread the folder says so where the gesture was made`() {
        documents(discardable = setOf(KernelCategory.DOCUMENT), succeeds = false)
        compose.onNodeWithText("An error occurred. Try again.", substring = true).assertDoesNotExist()

        compose.onNodeWithText("Remove unreadable additions").performClick()
        compose.waitForIdle()

        compose.onNodeWithText("An error occurred. Try again.", substring = true).assertExists()
    }

    @Test
    fun `additions this session cannot judge are shown without a way to remove them`() {
        documents(discardable = emptySet())

        compose.onNodeWithText("Unreadable addition · 2").assertExists()
        assertThat(shows("Remove unreadable additions")).isFalse()
    }
}
