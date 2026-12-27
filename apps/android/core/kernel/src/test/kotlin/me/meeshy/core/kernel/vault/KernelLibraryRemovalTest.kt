package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.founded
import org.junit.Test

/** Une liste partie avant un retrait ne ramène jamais l'élément retiré (#24586). */
@OptIn(ExperimentalCoroutinesApi::class)
class KernelLibraryRemovalTest {
    private val image = KernelCategory.IMAGE

    private fun incoming(name: String) =
        KernelIncoming(KernelPlainSource.of(ByteArray(40) { 7 }), name, "image/jpeg", image)

    @Test
    fun `un element supprime pendant la deuxieme page ne reparait pas`() = runTest {
        val gateway = FakeGateway(pageSize = 2)
        val vault = KernelVault(gateway, FakeOpaque(), scope = this as CoroutineScope, crypto = UnconfinedTestDispatcher(testScheduler))
        vault.create("1234")
        listOf("a.jpg", "b.jpg", "c.jpg").forEach { assertThat(vault.library.add(incoming(it))).isTrue() }
        vault.leave().join()
        vault.unlock("1234")
        var pages = 0
        gateway.onItems = {
            pages += 1
            if (pages == 2) {
                val gone = vault.library.state.value.entries.getValue(image).single { it.manifest.name == "c.jpg" }
                assertThat(vault.library.delete(gone)).isTrue()
            }
        }

        vault.library.loadEntries(image)

        assertThat(pages).isAtLeast(2)
        val names = vault.library.state.value.entries.getValue(image).map { it.manifest.name }
        assertThat(names).contains("b.jpg")
        assertThat(names).doesNotContain("c.jpg")
    }

    @Test
    fun `un ajout illisible retire pendant une relecture ne reparait pas`() = runTest {
        val gateway = founded(this)
        KernelDepositDevice(this, gateway).opened().leave().join()
        gateway.deposit("IMAGE", ByteArray(40), vaultId = "f".repeat(24))
        gateway.deposit("IMAGE", ByteArray(40))
        val vault = KernelDepositDevice(this, gateway).opened()
        advanceUntilIdle()
        vault.library.loadEntries(image)
        assertThat(vault.library.state.value.unreadable.getValue(image)).hasSize(1)
        gateway.whileListing = {
            gateway.whileListing = {}
            assertThat(vault.library.discardUnreadable(image)).isTrue()
        }

        vault.library.loadEntries(image)

        assertThat(gateway.items).hasSize(1)
        assertThat(vault.library.state.value.unreadable.getValue(image)).isEmpty()
        assertThat(vault.library.state.value.entries.getValue(image)).hasSize(1)
    }

    @Test
    fun `une liste partie apres le retrait croit la passerelle`() = runTest {
        val gateway = FakeGateway()
        val vault = KernelVault(gateway, FakeOpaque(), scope = this as CoroutineScope, crypto = UnconfinedTestDispatcher(testScheduler))
        vault.create("1234")
        vault.library.add(incoming("a.jpg"))
        val entry = vault.library.state.value.entries.getValue(image).single()
        vault.library.delete(entry)
        gateway.items += entry.row

        vault.library.loadEntries(image)

        assertThat(vault.library.state.value.entries.getValue(image).map { it.id }).containsExactly(entry.id)
    }
}
