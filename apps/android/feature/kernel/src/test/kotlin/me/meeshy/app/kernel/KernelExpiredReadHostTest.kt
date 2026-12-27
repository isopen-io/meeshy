package me.meeshy.app.kernel

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelItemRow
import me.meeshy.core.kernel.service.KernelService
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #23916 — ouvrir un élément sous une session expirée rend la porte du Kernel, jamais un chargement sans fin. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelExpiredReadHostTest {

    @get:Rule val compose = createComposeRule()

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After
    fun tearDown() {
        appScope.cancel()
    }

    private class HostClock(@Volatile var now: Long = 1_800_000_000_000L) : KernelClock {
        override fun now(): Long = now
    }

    /** La passerelle de l'hôte, qui GARDE ce qu'on y range et peut refuser la lecture d'une part. */
    private class StoringGateway(val inner: HostGateway = HostGateway()) : KernelServiceProviding by inner {
        private val rows = CopyOnWriteArrayList<KernelItemRow>()
        private val parts = ConcurrentHashMap<String, ByteArray>()
        @Volatile var readFailure: Exception? = null

        override suspend fun createItem(
            clientItemId: String,
            category: KernelCategory,
            encryptedManifest: String,
            wrappedDek: String,
            cipherSize: Long,
            partCount: Int,
            session: String,
        ): KernelService.CreatedItem {
            rows += KernelItemRow(clientItemId, clientItemId, category, cipherSize, partCount, encryptedManifest, wrappedDek, createdAt = "2026-12-18T10:00:00Z")
            return KernelService.CreatedItem(clientItemId, isCommitted = false)
        }

        override suspend fun uploadPart(itemId: String, index: Int, bytes: ByteArray, session: String) {
            parts["$itemId/$index"] = bytes
        }

        override suspend fun items(category: KernelCategory, cursor: String?, session: String) =
            KernelService.ItemPage(rows.filter { it.category == category }, null)

        override suspend fun downloadPart(itemId: String, index: Int, session: String): ByteArray {
            readFailure?.let { throw it }
            return parts.getValue("$itemId/$index")
        }
    }

    private val photo = hasContentDescription("beach.jpg") and hasClickAction()

    private fun openWithPhoto(gateway: StoringGateway, clock: HostClock) {
        val viewModel = KernelViewModel(gateway, HostClients(), SilentStateEvents, StillForeground, appScope, clock, memoryPins(), FakeKeepAccount())
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme { KernelScreen(onClose = {}, onCreatePassword = {}, viewModel = viewModel) }
            }
        }
        settle { viewModel.host.value is KernelHost.Ready }
        val vault = (viewModel.host.value as KernelHost.Ready).vault
        assertThat(runBlocking { vault.create("246813") }).isEqualTo(KernelCreateOutcome.CREATED)
        assertThat(runBlocking { vault.library.add(keptMedia("beach.jpg")) }).isTrue()
        settle { compose.onAllNodes(photo).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun shows(text: String) = compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun settle(condition: () -> Boolean) = compose.waitUntil(timeoutMillis = 5_000) {
        compose.waitForIdle()
        condition()
    }

    @Test
    fun `opening an item once the session expired here shows the door`() {
        val gateway = StoringGateway()
        val clock = HostClock()
        openWithPhoto(gateway, clock)

        clock.now = AFTER_EXPIRY
        compose.onAllNodes(photo).onFirst().performClick()

        settle { shows("Enter your Kernel code") }
        settle { gateway.inner.revoked.isNotEmpty() }
    }

    @Test
    fun `opening an item once the server forgot the session shows the door`() {
        val gateway = StoringGateway()
        openWithPhoto(gateway, HostClock())

        gateway.readFailure = KernelServiceError.SessionRequired
        compose.onAllNodes(photo).onFirst().performClick()

        settle { shows("Enter your Kernel code") }
    }

    private companion object {
        /** 3000-01-01, après l'échéance que [HostGateway] accorde. */
        const val AFTER_EXPIRY = 32_503_680_000_000L
    }
}
