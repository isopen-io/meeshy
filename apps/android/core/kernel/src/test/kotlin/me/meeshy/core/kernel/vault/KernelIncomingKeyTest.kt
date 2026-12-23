package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelCryptoException
import me.meeshy.core.kernel.KernelManifest
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.keep.KernelKeepRun
import me.meeshy.core.kernel.service.KernelCategory
import org.junit.Assert.assertThrows
import org.junit.Test

/** La clé d'un média vit aussi longtemps que l'opération qui s'en sert (#26070). */
class KernelIncomingKeyTest {

    /** Joue [beforeWork] une fois, entre la demande d'un travail et son exécution. */
    private class HookedDispatcher : CoroutineDispatcher() {
        var beforeWork: (() -> Unit)? = null

        override fun dispatch(context: CoroutineContext, block: Runnable) {
            beforeWork.also { beforeWork = null }?.invoke()
            block.run()
        }
    }

    private class Bench(scope: TestScope) {
        val gateway = FakeGateway()
        val work = HookedDispatcher()
        val vault = KernelVault(gateway, FakeOpaque(), scope = scope as CoroutineScope, crypto = work)
        val bytes = ByteArray(900) { 7 }
        val item = KernelIncoming(KernelPlainSource.of(bytes), "a.jpg", "image/jpeg", KernelCategory.IMAGE)

        suspend fun content(): ByteArray {
            vault.library.loadEntries(KernelCategory.IMAGE)
            return vault.library.content(vault.library.state.value.entries.getValue(KernelCategory.IMAGE).single())
        }
    }

    private suspend fun TestScope.bench() = Bench(this).also { it.vault.create("1234") }

    @Test
    fun `un media relache pendant sa garde se garde et reste lisible`() = runTest {
        val bench = bench()
        bench.work.beforeWork = { KernelKeepRun.discard(listOf(bench.item)) }

        assertThat(bench.vault.library.add(bench.item)).isTrue()

        assertThat(bench.content()).isEqualTo(bench.bytes)
    }

    @Test
    fun `un media relache entre son depot et ses parts reste lisible`() = runTest {
        val bench = bench()
        bench.gateway.onCreateItem = { KernelKeepRun.discard(listOf(bench.item)) }

        assertThat(bench.vault.library.add(bench.item)).isTrue()

        assertThat(bench.content()).isEqualTo(bench.bytes)
    }

    @Test
    fun `un media deja relache ne se garde plus`() = runTest {
        val bench = bench()
        KernelKeepRun.discard(listOf(bench.item))

        assertThat(bench.vault.library.add(bench.item)).isFalse()

        assertThat(bench.gateway.items).isEmpty()
    }

    @Test
    fun `une cle relachee ne scelle rien et ne s'enveloppe pas`() {
        val key = KernelCrypto.randomKey()
        val released = KernelCrypto.randomKey().also { it.fill(0) }
        val manifest = KernelManifestSample.of()
        listOf<() -> Unit>(
            { KernelCrypto.sealManifest(manifest, released) },
            { KernelCrypto.sealSegment(byteArrayOf(1), 0, true, released) },
            { KernelCrypto.wrapItemKey(released, key, "a") },
            { KernelCrypto.wrapItemKey(key, released, "a") },
            { KernelCrypto.wrapCategoryKey(released, key, "IMAGE") },
            { KernelCrypto.wrapMasterKey(released, key) },
        ).forEach { seal -> assertThrows(KernelCryptoException::class.java) { seal() } }
    }
}

private object KernelManifestSample {
    fun of() = KernelManifest(
        name = "a", mimeType = "image/jpeg", plainSize = 1, width = null, height = null, durationMs = null,
        thumbnail = null, addedAtEpochMillis = 0, source = null,
    )
}
