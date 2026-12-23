package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Runnable
import kotlinx.coroutines.async
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.keep.KernelKeepRun
import me.meeshy.core.kernel.service.KernelCategory
import org.junit.Test

/**
 * Les fenêtres que [UnconfinedTestDispatcher] ne montre jamais (audit adverse de #23850) : le déchiffrement des clés
 * SUSPEND, et une sortie peut s'y glisser. Ce dispatcher exécute [hook] juste avant le prochain bloc qu'on lui confie.
 */
private class HookDispatcher(private val inner: CoroutineDispatcher) : CoroutineDispatcher() {
    var hook: (() -> Unit)? = null
    override fun isDispatchNeeded(context: CoroutineContext): Boolean = true
    override fun dispatch(context: CoroutineContext, block: Runnable) {
        hook?.let {
            hook = null
            it()
        }
        inner.dispatch(context, block)
    }
}

class KernelVaultRaceTest {

    private val now = 1_800_000_000_000L

    private fun TestScope.vault(gateway: FakeGateway, crypto: CoroutineDispatcher) =
        KernelVault(gateway, FakeOpaque(), scope = this as CoroutineScope, clock = { now }, crypto = crypto)

    @Test
    fun `sortir PENDANT le déchiffrement de la clé maîtresse ne garde ni clé ni coffre ouvert, et révoque la session`() = runTest {
        val gateway = FakeGateway()
        val crypto = HookDispatcher(StandardTestDispatcher(testScheduler))
        val vault = vault(gateway, crypto)
        vault.create("1234")
        vault.leave().join()
        gateway.revoked.clear()

        crypto.hook = { vault.wentToBackground() }
        val outcome = vault.unlock("1234")
        testScheduler.advanceUntilIdle()

        assertThat(outcome).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.LOCKED))
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
        assertThat(vault.state.value.phase).isNotEqualTo(KernelPhase.Open)
        assertThat(vault.ring.session(now)).isNull()
        assertThat(gateway.revoked).isNotEmpty()
    }

    @Test
    fun `restreindre les clés PENDANT le déchiffrement d'une clé de dossier à code propre ne la garde pas`() = runTest {
        val gateway = FakeGateway()
        val crypto = HookDispatcher(StandardTestDispatcher(testScheduler))
        val vault = vault(gateway, crypto)
        vault.create("1234")
        vault.setOwnCode("5678", KernelCategory.VIDEO)
        vault.leave().join()
        vault.unlock("1234")

        crypto.hook = { vault.narrowKeys(setOf(KernelCategory.IMAGE)) }
        vault.unlock("5678", KernelCategory.VIDEO)
        testScheduler.advanceUntilIdle()

        assertThat(vault.isReadable(KernelCategory.VIDEO)).isFalse()
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isTrue()
    }

    @Test
    fun `sortir PENDANT le déchiffrement d'une clé de dossier à code propre ne la garde pas`() = runTest {
        val gateway = FakeGateway()
        val crypto = HookDispatcher(StandardTestDispatcher(testScheduler))
        val vault = vault(gateway, crypto)
        vault.create("1234")
        vault.setOwnCode("5678", KernelCategory.VIDEO)
        vault.leave().join()
        vault.unlock("1234")

        crypto.hook = { vault.leave() }
        val outcome = vault.unlock("5678", KernelCategory.VIDEO)
        testScheduler.advanceUntilIdle()

        assertThat(outcome).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.LOCKED))
        assertThat(vault.isReadable(KernelCategory.VIDEO)).isFalse()
    }

    @Test
    fun `sortir PENDANT l'enveloppement d'une création ne laisse aucun coffre ouvert`() = runTest {
        val gateway = FakeGateway()
        val crypto = HookDispatcher(StandardTestDispatcher(testScheduler))
        val vault = vault(gateway, crypto)

        crypto.hook = { vault.leave() }
        val outcome = vault.create("1234")
        testScheduler.advanceUntilIdle()

        assertThat(outcome).isEqualTo(KernelCreateOutcome.CREATED_BUT_LOCKED)
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
        assertThat(vault.ring.session(now)).isNull()
    }

    @Test
    fun `annuler une ouverture après l'accord révoque la session accordée`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway, StandardTestDispatcher(testScheduler))
        vault.create("1234")
        vault.leave().join()
        testScheduler.advanceUntilIdle()
        gateway.revoked.clear()

        val opening = async { vault.unlock("1234") }
        gateway.onUnlockFinish = { opening.cancel() }
        testScheduler.advanceUntilIdle()

        assertThat(opening.isCancelled).isTrue()
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
        assertThat(gateway.revoked).isNotEmpty()
    }

    @Test
    fun `un kernel-state venu d'ailleurs révoque la session de cet appareil, pas seulement ses clés`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway, StandardTestDispatcher(testScheduler))
        vault.create("1234")
        testScheduler.advanceUntilIdle()
        gateway.revoked.clear()

        vault.stateChanged(KernelStateEvent("category-code-changed", origin = null))?.join()
        testScheduler.advanceUntilIdle()

        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
        assertThat(gateway.revoked).isNotEmpty()
    }

    @Test
    fun `un nouvel essai du MÊME dépôt, repris par la passerelle en attente, reste lisible`() = runTest {
        val gateway = FakeGateway().apply { failUploads = 1 }
        val vault = vault(gateway, StandardTestDispatcher(testScheduler))
        vault.create("1234")
        val bytes = ByteArray(2_000) { it.toByte() }
        val incoming = KernelIncoming(KernelPlainSource.of(bytes), "a.jpg", "image/jpeg", KernelCategory.IMAGE)

        assertThat(vault.library.add(incoming)).isFalse()
        assertThat(vault.library.add(incoming)).isTrue()

        vault.library.loadEntries(KernelCategory.IMAGE)
        val entry = vault.library.state.value.entries.getValue(KernelCategory.IMAGE).single()
        assertThat(vault.library.content(entry)).isEqualTo(bytes)
    }

    @Test
    fun `la garde relâche la clé d'un dépôt CONFIRMÉ, et garde celle d'un échec pour que sa reprise reste lisible`() = runTest {
        val gateway = FakeGateway().apply { failUploads = 1 }
        val vault = vault(gateway, StandardTestDispatcher(testScheduler))
        vault.create("1234")
        val bytes = ByteArray(2_000) { it.toByte() }
        val items = listOf(KernelIncoming(KernelPlainSource.of(bytes), "a.jpg", "image/jpeg", KernelCategory.IMAGE))

        val first = KernelKeepRun.resume(items, from = 0) { vault.library.add(it) }
        assertThat(first).isEqualTo(0)
        assertThat(items.single().isReleased).isFalse()

        val retried = KernelKeepRun.resume(items, from = first) { vault.library.add(it) }
        assertThat(retried).isEqualTo(1)
        assertThat(items.single().isReleased).isTrue()

        vault.library.loadEntries(KernelCategory.IMAGE)
        val entry = vault.library.state.value.entries.getValue(KernelCategory.IMAGE).single()
        assertThat(vault.library.content(entry)).isEqualTo(bytes)
    }

    @Test
    fun `une liste déchiffrée avant une sortie, ou pour un dossier refermé, ne se publie pas`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway, StandardTestDispatcher(testScheduler))
        vault.create("1234")
        val before = vault.epoch
        var published = 0

        assertThat(vault.publishIfInside(before, KernelCategory.IMAGE) { published++ }).isTrue()
        vault.closeCategories(setOf(KernelCategory.VIDEO))
        assertThat(vault.publishIfInside(before, KernelCategory.VIDEO) { published++ }).isFalse()
        vault.leave().join()
        assertThat(vault.publishIfInside(before) { published++ }).isFalse()

        assertThat(published).isEqualTo(1)
    }

    @Test
    fun `l'annonce d'une pièce choisie ne dit jamais son nom dans un journal`() {
        val started = KernelPickEvent.Started("id", "vacances-secretes.jpg", "image/jpeg", thumbnail = null)
        assertThat(started.toString()).doesNotContain("vacances")
    }
}
