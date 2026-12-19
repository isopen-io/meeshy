package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelCategoryMode
import org.junit.Test

/**
 * Relecture de la PR #24478 — une écriture chez la passerelle va AU BOUT même si l'écran qui l'a lancée part, comme
 * les `Task` non structurées d'iOS. Sans cela, la destruction lancée depuis les réglages annulait sa propre relecture
 * d'état (la phase passée de Open à Loading retire l'écran qui la porte) et restait sur « Ouverture du Kernel » ; un
 * retour pendant un changement de code coupait l'enregistrement OPAQUE en plein vol, sans relecture d'état.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class KernelVaultOutlivesScreenTest {

    private fun TestScope.vault(gateway: FakeGateway) =
        KernelVault(gateway, FakeOpaque(), scope = this as CoroutineScope, clock = { 1_800_000_000_000L },
            crypto = UnconfinedTestDispatcher(testScheduler))

    @Test
    fun `une destruction dont l'ecran part pendant la relecture finit sur Detruit, sans evenement socket`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("246813")
        gateway.destroyedAt = "2026-12-18T10:00:00Z"
        val reread = CompletableDeferred<Unit>()
        gateway.onStatus = { reread.await() }

        val screen = launch { vault.destroy("pw") }
        runCurrent()
        screen.cancel()
        reread.complete(Unit)
        advanceUntilIdle()

        assertThat(vault.state.value.phase).isInstanceOf(KernelPhase.Destroyed::class.java)
        assertThat(vault.state.value.isWorking).isFalse()
    }

    @Test
    fun `un changement de code dont l'ecran part pendant l'enregistrement va au bout et relit l'etat`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("246813")
        val reads = vault.state.value.statusReads
        val applied = CompletableDeferred<Unit>()
        gateway.onCodeFinish = { applied.await() }

        val screen = launch { vault.changeVaultCode("975318") }
        runCurrent()
        screen.cancel()
        applied.complete(Unit)
        advanceUntilIdle()

        assertThat(gateway.records["VAULT"]).isEqualTo("rec:975318")
        assertThat(vault.state.value.statusReads).isGreaterThan(reads)
        assertThat(vault.state.value.isWorking).isFalse()
    }

    @Test
    fun `le retrait d'un code propre dont l'ecran part va au bout et rend le dossier au code du Kernel`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("246813")
        vault.setOwnCode("975318", KernelCategory.VIDEO)
        val applied = CompletableDeferred<Unit>()
        gateway.onCodeFinish = { applied.await() }

        val screen = launch { vault.removeOwnCode(KernelCategory.VIDEO) }
        runCurrent()
        screen.cancel()
        applied.complete(Unit)
        advanceUntilIdle()

        assertThat(vault.mode(KernelCategory.VIDEO)).isEqualTo(KernelCategoryMode.INHERITED)
    }
}
