package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelCryptoException
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.kept.KernelKeptComposition
import me.meeshy.core.kernel.kept.KernelKeptDraft
import me.meeshy.core.kernel.kept.keptMessage
import me.meeshy.core.kernel.kept.keptPiece
import me.meeshy.core.kernel.service.KernelCategory
import org.junit.Test

/**
 * La clé d'un brouillon vit aussi longtemps que la garde qui s'en sert. Chaque témoin renonce ou sort à l'instant précis
 * d'un scellement, puis relit tout ce que la passerelle a reçu.
 */
class KernelItemKeyRaceTest {

    /** Joue [beforeSealing] une fois, entre la demande d'un scellement et son exécution. */
    private class SealingDispatcher(private val inner: CoroutineDispatcher) : CoroutineDispatcher() {
        var beforeSealing: (() -> Unit)? = null

        override fun dispatch(context: CoroutineContext, block: Runnable) {
            beforeSealing.also { beforeSealing = null }?.invoke()
            block.run()
        }
    }

    private class Bench(scope: TestScope) {
        val gateway = FakeKeptGateway()
        val sealing = SealingDispatcher(UnconfinedTestDispatcher(scope.testScheduler))
        val vault = KernelVault(gateway, FakeOpaque(), scope = scope as CoroutineScope, clock = { 1_800_000_000_000L }, crypto = sealing)

        suspend fun keep(draft: KernelKeptDraft) = vault.kept.keep(draft, "me") { null }

        fun everyDepositHasItsOwnKey() {
            val erased = ByteArray(32)
            fun opens(open: () -> Unit) = try { open(); true } catch (_: KernelCryptoException) { false }
            val base = gateway.base
            val manifests = gateway.deposits.map { it.encryptedManifest } + base.items.map { it.encryptedManifest }
            manifests.forEach { assertThat(opens { KernelCrypto.openManifestJson(it, erased) }).isFalse() }
            base.parts.forEach { (at, sealed) ->
                assertThat(opens { KernelCrypto.openSegment(sealed, at.second.toLong(), isLast = true, dek = erased) }).isFalse()
            }
            vault.ring.keptKey()?.use { ck ->
                gateway.deposits.forEach { assertThat(KernelCrypto.unwrapItemKey(it.wrappedDek, ck, it.clientItemId)).isNotEqualTo(erased) }
            }
        }
    }

    private suspend fun TestScope.bench() = Bench(this).also { it.vault.create("1234") }

    private fun draft() = (
        KernelKeptDraft.compose(
            keptMessage(pieces = listOf(keptPiece("a"))), listOf(KernelPlainSource.of(byteArrayOf(4, 5))), "me", 1_800_000_000_000L,
        ) as KernelKeptComposition.Ready
    ).draft

    @Test
    fun `renoncer pendant le scellement ne depose rien`() = runTest {
        val bench = bench()
        val draft = draft()
        bench.sealing.beforeSealing = { bench.vault.kept.abandon(draft) }

        val outcome = bench.keep(draft)

        bench.everyDepositHasItsOwnKey()
        assertThat(outcome).isEqualTo(KernelKeepOutcome.Abandoned)
        assertThat(bench.gateway.rows).isEmpty()
        assertThat(bench.gateway.committed).isEmpty()
    }

    @Test
    fun `sortir du Kernel pendant le scellement ne depose rien`() = runTest {
        val bench = bench()
        bench.vault.kept.prepare()
        bench.sealing.beforeSealing = { bench.vault.leave() }

        val outcome = bench.keep(draft())

        assertThat(outcome).isEqualTo(KernelKeepOutcome.Failed(KernelProblem.LOCKED))
        assertThat(bench.gateway.deposits).isEmpty()
    }

    @Test
    fun `deux gardes du meme brouillon n'en font qu'une, lisible`() = runTest {
        val bench = bench()
        val draft = draft()
        val gate = CompletableDeferred<Unit>()
        bench.gateway.onUpload = { gate.await() }
        val first = async { bench.keep(draft) }
        testScheduler.runCurrent()
        val second = async { bench.keep(draft) }
        testScheduler.runCurrent()
        assertThat(bench.gateway.deposits).hasSize(1)
        gate.complete(Unit)

        assertThat(listOf(first.await(), second.await())).containsExactly(KernelKeepOutcome.Kept("k0"), KernelKeepOutcome.Kept("k0"))
        bench.everyDepositHasItsOwnKey()
        assertThat(bench.gateway.deposits).hasSize(1)
        assertThat(bench.vault.kept.open(bench.vault.kept.state.value.entries.single())).isInstanceOf(KernelKeptOpening.Opened::class.java)
    }

    @Test
    fun `renoncer pendant l'envoi arrete la garde et retire son depot`() = runTest {
        val bench = bench()
        val draft = draft()
        bench.gateway.onUpload = { bench.vault.kept.abandon(draft) }

        assertThat(bench.keep(draft)).isEqualTo(KernelKeepOutcome.Abandoned)

        assertThat(bench.gateway.rows).isEmpty()
        assertThat(bench.gateway.committed).isEmpty()
        assertThat(bench.keep(draft)).isEqualTo(KernelKeepOutcome.Abandoned)
        bench.everyDepositHasItsOwnKey()
    }

    @Test
    fun `renoncer pendant le depot retire ce que la passerelle a cree`() = runTest {
        val bench = bench()
        val draft = draft()
        bench.gateway.onCreate = { bench.vault.kept.abandon(draft) }

        assertThat(bench.keep(draft)).isEqualTo(KernelKeepOutcome.Abandoned)
        assertThat(bench.gateway.deposits).hasSize(1)
        assertThat(bench.gateway.rows).isEmpty()
    }

    @Test
    fun `renoncer apres un echec retire le depot reste en attente`() = runTest {
        val bench = bench()
        val draft = draft()
        bench.gateway.base.failUploads = 1
        assertThat(bench.keep(draft)).isInstanceOf(KernelKeepOutcome.Failed::class.java)
        assertThat(bench.gateway.rows).hasSize(1)

        bench.vault.kept.abandon(draft)
        testScheduler.advanceUntilIdle()

        assertThat(bench.gateway.rows).isEmpty()
    }

    @Test
    fun `renoncer trop tard n'efface jamais un message garde`() = runTest {
        val bench = bench()
        val draft = draft()
        assertThat(bench.keep(draft)).isEqualTo(KernelKeepOutcome.Kept("k0"))

        bench.vault.kept.abandon(draft)
        testScheduler.advanceUntilIdle()

        assertThat(bench.gateway.committed).containsExactly("k0")
        assertThat(bench.gateway.rows).hasSize(1)
    }

    @Test
    fun `quitter l'ecran apres la validation n'efface pas le message garde`() = runTest {
        val bench = bench()
        val draft = draft()
        val gate = CompletableDeferred<Unit>()
        bench.gateway.onList = { gate.await() }
        val keeping = async { bench.keep(draft) }
        testScheduler.runCurrent()
        assertThat(bench.gateway.committed).containsExactly("k0")

        keeping.cancel()
        testScheduler.advanceUntilIdle()

        assertThat(bench.gateway.rows).hasSize(1)
        gate.complete(Unit)
    }

    @Test
    fun `restreindre les cles n'en laisse pas revenir une par une pose en vol`() = runTest {
        val bench = bench()
        bench.gateway.onEnsureFolder = { bench.vault.narrowKeys(setOf(KernelCategory.IMAGE)) }

        assertThat(bench.vault.kept.prepare()).isFalse()

        assertThat(bench.vault.ring.keptKey()).isNull()
    }
}
