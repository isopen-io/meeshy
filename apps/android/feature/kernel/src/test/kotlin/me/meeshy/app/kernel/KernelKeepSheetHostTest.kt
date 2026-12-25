package me.meeshy.app.kernel

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * La feuille G6 (#24445, miroir de `KernelKeepSheet` d'iOS) : elle dit où le média se range sans le demander, ouvre le
 * Kernel par la porte de My Kernel, se FERME dès qu'il est lisible et laisse la garde finir en arrière-plan. La fermer
 * avant, c'est sortir du Kernel sans rien garder.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelKeepSheetHostTest {

    @get:Rule val compose = createComposeRule()

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After
    fun tearDown() {
        appScope.cancel()
    }

    /** Chaque tour laisse le fil principal au repos : une écriture faite hors composition y atteint le recomposeur. */
    private fun settle(condition: () -> Boolean) = compose.waitUntil(timeoutMillis = 5_000) {
        compose.waitForIdle()
        condition()
    }

    private fun shows(text: String) = compose.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    private fun describes(text: String) = compose.onAllNodesWithContentDescription(text).fetchSemanticsNodes().isNotEmpty()

    /** Un Kernel déjà créé, fermé : la feuille montre sa porte. */
    private fun lockedKernel(): KeepGateway {
        val gateway = KeepGateway()
        runBlocking {
            val setup = KernelVault(gateway, HostOpaque(), appScope)
            setup.refresh()
            assertThat(setup.create(KEEP_CODE)).isEqualTo(KernelCreateOutcome.CREATED)
            setup.leave().join()
        }
        gateway.inner.revoked.clear()
        return gateway
    }

    private fun sheet(parts: KeepParts, closes: AtomicInteger): KernelKeepViewModel {
        val viewModel = parts.viewModel()
        compose.setContent {
            CompositionLocalProvider(LocalReduceMotion provides true) {
                MeeshyTheme { KernelKeepSheet(onClose = { closes.incrementAndGet() }, onCreatePassword = {}, viewModel = viewModel) }
            }
        }
        return viewModel
    }

    private fun lockedVault(viewModel: KernelKeepViewModel): KernelVault {
        settle {
            (viewModel.host.value as? KernelHost.Ready)?.vault?.state?.value?.phase is KernelPhase.Locked
        }
        return (viewModel.host.value as KernelHost.Ready).vault
    }

    @Test
    fun `the sheet says where the media goes, without asking`() {
        val parts = KeepParts(lockedKernel(), appScope)
        parts.coordinator.present(KernelKeepBatch(listOf(keptMedia("beach.jpg")), owner = "me"))

        sheet(parts, AtomicInteger(0))

        settle { describes("beach.jpg. Filed in Images.") }
        assertThat(shows("Add to Kernel")).isTrue()
    }

    @Test
    fun `several media say how many and that each is filed by its type`() {
        val parts = KeepParts(lockedKernel(), appScope)
        parts.coordinator.present(KernelKeepBatch(listOf(keptMedia("a.jpg"), keptMedia("b.mp4", mimeType = "video/mp4")), owner = "me"))

        sheet(parts, AtomicInteger(0))

        settle { shows("2 media") }
        assertThat(describes("a.jpg. Filed in Images.")).isTrue()
        assertThat(describes("b.mp4. Filed in Videos.")).isTrue()
    }

    @Test
    fun `the first add on this device says the code is asked once`() {
        val parts = KeepParts(DepositKeepGateway(lockedKernel()), appScope)
        parts.coordinator.present(KernelKeepBatch(listOf(keptMedia("beach.jpg")), owner = "me"))

        sheet(parts, AtomicInteger(0))

        settle { shows(CODE_ONCE) }
    }

    @Test
    fun `nothing is promised when the code is asked at every add`() {
        val asking = KeepParts(DepositKeepGateway(lockedKernel()), appScope).also { it.pins.of("me").update { pin -> pin.requiringCode() } }
        asking.coordinator.present(KernelKeepBatch(listOf(keptMedia("beach.jpg")), owner = "me"))
        lockedVault(sheet(asking, AtomicInteger(0)))
        compose.waitForIdle()
        assertThat(shows(CODE_ONCE)).isFalse()
    }

    @Test
    fun `an older gateway promises nothing`() {
        val parts = KeepParts(lockedKernel(), appScope)
        parts.coordinator.present(KernelKeepBatch(listOf(keptMedia("beach.jpg")), owner = "me"))
        lockedVault(sheet(parts, AtomicInteger(0)))
        compose.waitForIdle()
        assertThat(shows(CODE_ONCE)).isFalse()
    }

    @Test
    fun `the code given, the sheet closes and the keep ends in the background, out of the Kernel`() {
        val gateway = lockedKernel()
        val parts = KeepParts(gateway, appScope)
        val item = keptMedia("beach.jpg")
        parts.coordinator.present(KernelKeepBatch(listOf(item), owner = "me"))
        val closes = AtomicInteger(0)
        val viewModel = sheet(parts, closes)
        val vault = lockedVault(viewModel)

        runBlocking { viewModel.unlock(KEEP_CODE, null) }

        settle { closes.get() == 1 }
        settle { parts.announcer.kept.isNotEmpty() }
        assertThat(parts.announcer.kept.single().single()).isSameInstanceAs(item)
        assertThat(gateway.created).containsExactly(item.clientItemId)
        settle { gateway.inner.revoked.isNotEmpty() }
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
    }

    /** Le lot redemandé porte les MÊMES médias : la feuille les garde une fois (#26070). */
    private fun keepsTheItem(gateway: KeepGateway, parts: KeepParts, viewModel: KernelKeepViewModel, item: KernelIncoming) {
        lockedVault(viewModel)
        runBlocking { viewModel.unlock(KEEP_CODE, null) }
        settle { parts.announcer.kept.isNotEmpty() }
        assertThat(gateway.created).containsExactly(item.clientItemId)
    }

    @Test
    fun `the same media asked again before the sheet takes them are still kept`() {
        val gateway = lockedKernel()
        val parts = KeepParts(gateway, appScope)
        val item = keptMedia("beach.jpg")
        parts.coordinator.resumer(listOf(item))
        parts.coordinator.resumer(listOf(item))

        keepsTheItem(gateway, parts, sheet(parts, AtomicInteger(0)), item)
    }

    @Test
    fun `the same media asked again while the sheet shows them are still kept`() {
        val gateway = lockedKernel()
        val parts = KeepParts(gateway, appScope)
        val item = keptMedia("beach.jpg")
        parts.coordinator.resumer(listOf(item))
        val viewModel = sheet(parts, AtomicInteger(0))
        parts.coordinator.resumer(listOf(item))

        keepsTheItem(gateway, parts, viewModel, item)
    }

    @Test
    fun `closing before the code leaves the Kernel and keeps nothing`() {
        val gateway = lockedKernel()
        val parts = KeepParts(gateway, appScope)
        parts.coordinator.present(KernelKeepBatch(listOf(keptMedia("beach.jpg")), owner = "me"))
        val closes = AtomicInteger(0)
        val viewModel = sheet(parts, closes)
        lockedVault(viewModel)

        compose.onAllNodesWithContentDescription("Close").onFirst().performClick()

        settle { closes.get() == 1 }
        assertThat(viewModel.isHandedOff).isFalse()
        assertThat(gateway.created).isEmpty()
        assertThat(parts.announcer.anything).isFalse()
    }

    @Test
    fun `a sheet without a batch closes at once`() {
        val parts = KeepParts(lockedKernel(), appScope)
        val closes = AtomicInteger(0)

        sheet(parts, closes)

        settle { closes.get() == 1 }
    }

    private companion object {
        const val CODE_ONCE = "Once on this device, then never again to add."
    }

    /** #26073 — la feuille ouverte appartient au compte qui l'a demandée : un autre n'ouvre rien d'ici et ne range rien. */
    @Test
    fun `another account closes the sheet, and nothing goes to its Kernel`() {
        for (next in listOf("someone-else", null)) {
            val gateway = lockedKernel()
            val parts = KeepParts(gateway, appScope)
            val item = keptMedia("beach.jpg")
            parts.coordinator.present(KernelKeepBatch(listOf(item), owner = "me"))
            val viewModel = parts.viewModel()
            lockedVault(viewModel)

            parts.account.state.value = next

            settle { viewModel.items.value.isEmpty() }
            assertThat(item.isReleased).isTrue()
            assertThat(runBlocking { viewModel.unlock(KEEP_CODE, null) }).isNull()
            assertThat(runBlocking { viewModel.create(KEEP_CODE) }).isEqualTo(KernelCreateOutcome.FAILED)
            assertThat(viewModel.handOff()).isFalse()
            assertThat(gateway.created).isEmpty()
            assertThat(parts.announcer.anything).isFalse()
        }
    }

    @Test
    fun `the sheet on screen leaves when the account does`() {
        val parts = KeepParts(lockedKernel(), appScope)
        parts.coordinator.present(KernelKeepBatch(listOf(keptMedia("beach.jpg")), owner = "me"))
        val closes = AtomicInteger(0)
        lockedVault(sheet(parts, closes))

        parts.account.state.value = "someone-else"

        settle { closes.get() == 1 }
        assertThat(describes("beach.jpg. Filed in Images.")).isFalse()
    }
}
