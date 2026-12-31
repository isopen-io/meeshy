package me.meeshy.app.kernel

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.google.common.truth.Truth.assertThat
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelLibraryState
import me.meeshy.core.kernel.vault.KernelLockInfo
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.core.kernel.vault.KernelUnlockOutcome
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Durcissement du Kernel (#24443), miroir du lot iOS #22449 : quitter l'hôte RÉVOQUE la session ; le code d'un dossier
 * lit le compteur du coffre ; « Annuler » de N5 rend la main sans rien fermer de plus que ce que l'hôte décide.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelLeaveAndCountHostTest {

    @get:Rule val compose = createComposeRule()

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After
    fun tearDown() {
        appScope.cancel()
    }

    private class Taps {
        val exits = AtomicInteger(0)
        val tried = CopyOnWriteArrayList<KernelCategory>()
    }

    private fun info(failures: Int, before: Int, pauseMs: Long = 0, destroysNext: Boolean = false) = KernelLockInfo(
        failures = failures,
        attemptsBeforeNextConsequence = before,
        nextConsequenceIsDestroy = destroysNext,
        nextPauseMs = pauseMs,
        nextFailureDestroys = destroysNext,
    )

    /** L'accueil du Kernel ouvert, le dossier Images fermé par son code propre. */
    private fun home(lockInfo: KernelLockInfo, taps: Taps, outcome: KernelUnlockOutcome? = null) {
        val facts = KernelHomeFacts(
            library = KernelLibraryState(entries = KernelCategory.entries.filter { it != KernelCategory.IMAGE }.associateWith { emptyList() }),
            readable = setOf(KernelCategory.VIDEO, KernelCategory.DOCUMENT, KernelCategory.AUDIO),
            recentFolders = emptyList(),
            decodeKey = "",
            folderCode = KernelFolderFacts(lockInfo = lockInfo, statusReads = 1),
            isWorking = false,
        )
        val actions = KernelHomeActions(
            decodeEverything = {},
            read = { _, _ -> null },
            unlockCategory = { _, category ->
                taps.tried += category
                outcome
            },
            delete = {},
            categoryEntered = {},
            categoryLeft = {},
            openSettings = {},
            exit = { taps.exits.incrementAndGet() },
        )
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme { KernelHome(facts, remember { KernelThumbnails() }, actions) }
            }
        }
        compose.onAllNodes(hasContentDescription("Images") and hasClickAction()).onFirst().performClick()
    }

    private fun shows(text: String) = compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    /**
     * Le dernier point se remplit sous les yeux avant que le code parte : l'horloge passe ce battement, comme N12. Sous
     * l'en-tête et la rangée des dossiers, les dernières rangées du pavé passent sous le bas de l'écran de Robolectric :
     * un appui hors de la fenêtre ne touche rien, donc chaque touche est d'abord amenée à l'écran (run 50380446671).
     */
    private fun type(code: String) {
        code.forEach { compose.onNodeWithContentDescription(it.toString()).performScrollTo().performClick() }
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
    }

    /**
     * Une écriture faite HORS composition n'atteint le recomposeur qu'au repos du fil principal : sous Robolectric,
     * `waitUntil` seul avance l'horloge sans jamais l'y laisser (run 50351846369).
     */
    private fun settle(condition: () -> Boolean) = compose.waitUntil(timeoutMillis = 5_000) {
        compose.waitForIdle()
        condition()
    }

    @Test
    fun `a folder code reads the attempts left on the Kernel itself`() {
        home(info(failures = 4, before = 2, pauseMs = 12 * HOUR_MS), Taps())

        compose.onNodeWithText("Enter the code for the Images folder").assertExists()
        compose.onNodeWithText("2 more attempts before a pause of 12 h.").assertExists()
    }

    @Test
    fun `a wrong folder code says what the Kernel counted`() {
        val taps = Taps()
        home(info(failures = 4, before = 2, pauseMs = 12 * HOUR_MS), taps, KernelUnlockOutcome.Wrong(info(failures = 5, before = 1, pauseMs = 12 * HOUR_MS)))

        type("135792")

        settle { shows("1 more attempt before a pause of 12 h.") }
        assertThat(taps.tried).containsExactly(KernelCategory.IMAGE)
        assertThat(shows("Incorrect code.")).isTrue()
    }

    @Test
    fun `cancelling the last warning of a folder returns home and keeps the Kernel open`() {
        val taps = Taps()
        home(info(failures = 9, before = 1, destroysNext = true), taps)
        compose.onNodeWithText("One more failure will permanently destroy your Kernel").assertExists()

        compose.onNodeWithText("Cancel").performScrollTo().performClick()

        settle { shows("Nothing here yet") }
        assertThat(shows("One more failure will permanently destroy your Kernel")).isFalse()
        assertThat(shows("Enter the code for the Images folder")).isFalse()
        assertThat(taps.exits.get()).isEqualTo(0)
        assertThat(taps.tried).isEmpty()
    }

    private fun screen(gateway: HostGateway, closes: AtomicInteger): KernelViewModel {
        val viewModel = KernelViewModel(gateway, HostClients(), SilentStateEvents, StillForeground, appScope, SystemKernelClock(), memoryPins(), FakeKeepAccount())
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme { KernelScreen(onClose = { closes.incrementAndGet() }, onCreatePassword = {}, viewModel = viewModel) }
            }
        }
        compose.waitUntil(timeoutMillis = 5_000) { viewModel.host.value is KernelHost.Ready }
        return viewModel
    }

    @Test
    fun `cancelling the last warning of the Kernel leaves it`() {
        val gateway = HostGateway().apply {
            hasVault = true
            failures = 9
            nextFailureDestroys = true
        }
        val closes = AtomicInteger(0)
        screen(gateway, closes)
        settle { shows("One more failure will permanently destroy your Kernel") }

        compose.onNodeWithText("Cancel").performScrollTo().performClick()

        compose.waitUntil(timeoutMillis = 5_000) { closes.get() == 1 }
    }

    @Test
    fun `the cross revokes the open session on the server, not only the keys on the device`() {
        val gateway = HostGateway()
        val closes = AtomicInteger(0)
        val viewModel = screen(gateway, closes)
        val vault = (viewModel.host.value as KernelHost.Ready).vault
        assertThat(runBlocking { vault.create("246813") }).isEqualTo(KernelCreateOutcome.CREATED)
        compose.waitUntil(timeoutMillis = 5_000) { vault.state.value.phase == KernelPhase.Open }

        compose.onNodeWithContentDescription("Close").performClick()

        compose.waitUntil(timeoutMillis = 5_000) { gateway.revoked.isNotEmpty() }
        assertThat(gateway.revoked).containsExactly("s1")
        assertThat(closes.get()).isEqualTo(1)
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
    }

    private companion object {
        const val HOUR_MS = 3_600_000L
    }
}
