package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import java.lang.ref.WeakReference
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

    /** Un lot tient tous ses médias : chacun rend ses octets en clair dès qu'il est rangé, sans attendre les autres (#24643). */
    @Test
    fun `chaque media range rend ses octets avant que le suivant parte`() = runTest {
        val bench = bench()
        val (first, vanishing) = watchedMedia("a.jpg")
        val items = listOf(first, watchedMedia("b.jpg").first)

        val kept = KernelKeepRun.resume(items, from = 0) { item ->
            if (item === items[1]) {
                assertThat(items[0].source).isNull()
                assertThat(items[0].thumbnail).isNull()
                assertThat(vanishing.isCollected()).isTrue()
                assertThat(items[1].source).isNotNull()
            }
            bench.vault.library.add(item)
        }

        assertThat(kept).isEqualTo(2)
        assertThat(items.map { it.size }).containsExactly(900L, 900L)
        assertThat(items.map { it.source }).containsExactly(null, null)
    }

    /** Un média et la seule référence faible à ses octets : aucune trame du témoin ne les tient. */
    private fun watchedMedia(name: String): Pair<KernelIncoming, WeakReference<ByteArray>> {
        val bytes = ByteArray(900) { 5 }
        val item = KernelIncoming(KernelPlainSource.of(bytes), name, "image/jpeg", KernelCategory.IMAGE, thumbnail = byteArrayOf(1))
        return item to WeakReference(bytes)
    }

    private fun WeakReference<ByteArray>.isCollected(): Boolean {
        repeat(50) {
            if (get() == null) return true
            System.gc()
            Thread.sleep(10)
        }
        return get() == null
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
