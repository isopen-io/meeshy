package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.withTimeout
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelKeepPermit
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.core.kernel.vault.KernelVault
import org.junit.After
import org.junit.Test

/**
 * G7 (#24445, miroir de `KernelBackgroundKeepTests` d'iOS) : la garde continue sans écran sous le coffre que la feuille
 * lui remet, puis SORT du Kernel ; elle dit sa fin — vert, ou l'échec et de quoi reprendre les MÊMES éléments — et se
 * tait quand le compte change.
 */
class KernelBackgroundKeepTest {

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After
    fun tearDown() {
        appScope.cancel()
    }

    private suspend fun openVault(gateway: KeepGateway): KernelVault {
        val vault = KernelVault(gateway, HostOpaque(), appScope)
        vault.refresh()
        assertThat(vault.create(KEEP_CODE)).isEqualTo(KernelCreateOutcome.CREATED)
        return vault
    }

    private suspend fun until(condition: () -> Boolean) {
        withTimeout(5_000) { while (!condition()) delay(10) }
    }

    @Test
    fun `the batch is kept without a screen, then the Kernel is left and the green toast says where`() = runBlocking {
        val gateway = KeepGateway()
        val parts = KeepParts(gateway, appScope)
        val vault = openVault(gateway)
        val items = listOf(keptMedia("a.jpg"), keptMedia("b.mp4", mimeType = "video/mp4"))

        parts.background.keep(items, from = 0, vault = vault, owner = "me") {}.join()

        assertThat(gateway.created).containsExactly(items[0].clientItemId, items[1].clientItemId).inOrder()
        assertThat(parts.announcer.kept.single()).containsExactlyElementsIn(items).inOrder()
        assertThat(parts.announcer.keptWithoutCode).containsExactly(false)
        assertThat(parts.announcer.stops).isEmpty()
        until { gateway.inner.revoked.isNotEmpty() }
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
        assertThat(parts.background.holds(vault)).isFalse()
    }

    @Test
    fun `a keep of several items reads each folder and the state once, at the end`() = runBlocking {
        val gateway = KeepGateway()
        val parts = KeepParts(gateway, appScope)
        until { gateway.reads.isNotEmpty() }
        val vault = openVault(gateway)
        gateway.reads.clear()

        parts.background.keep(
            listOf(keptMedia("a.jpg"), keptMedia("b.jpg"), keptMedia("c.jpg"), keptMedia("d.mp4", mimeType = "video/mp4")),
            from = 0, vault = vault, owner = "me",
        ) {}.join()

        assertThat(gateway.created).hasSize(4)
        assertThat(gateway.reads).containsExactly(KernelCategory.IMAGE, KernelCategory.VIDEO, null).inOrder()
    }

    /** #22821 : la feuille du code a pu rester ouverte longtemps ; l'auteur qui retire sa permission entre-temps est obéi. */
    @Test
    fun `a permission withdrawn when the code is given seals nothing and says so`() = runBlocking {
        val gateway = KeepGateway()
        val parts = KeepParts(gateway, appScope)
        val vault = openVault(gateway)
        val rendered = keptMedia("oeuvre.mp4", mimeType = "video/mp4", permission = { false })
        val mine = keptMedia("a.jpg")

        parts.background.keep(listOf(rendered, mine), from = 0, vault = vault, owner = "me") {}.join()

        assertThat(gateway.created).containsExactly(mine.clientItemId)
        assertThat(rendered.isReleased).isTrue()
        assertThat(parts.announcer.kept.single()).containsExactly(mine)
        assertThat(parts.announcer.refusals).containsExactly(KernelKeepRefusal.UNREADABLE)
        assertThat(parts.announcer.refusedNames).containsExactly("oeuvre.mp4")
        assertThat(parts.announcer.stops).isEmpty()
    }

    /** Une coupure réseau ne dit rien de l'auteur : rien ne part, et « Réessayer » tient encore le rendu. */
    @Test
    fun `a permission the network hides seals nothing, and the retry still holds the rendering`() = runBlocking {
        val gateway = KeepGateway()
        val parts = KeepParts(gateway, appScope)
        val rendered = keptMedia("oeuvre.jpg", permission = permissionReadLater())
        val again = CopyOnWriteArrayList<KernelIncoming>()

        parts.background.keep(listOf(rendered), from = 0, vault = openVault(gateway), owner = "me") { again += it }.join()

        assertThat(gateway.created).isEmpty()
        assertThat(rendered.isReleased).isFalse()
        assertThat(parts.announcer.refusals).isEmpty()
        assertThat(parts.announcer.stops.single().problem).isEqualTo(KernelProblem.GENERIC)
        parts.announcer.stops.single().retry()
        assertThat(again).containsExactly(rendered)
        assertThat(rendered.permit()).isEqualTo(KernelKeepPermit.GRANTED)
    }

    /** L'app quittée pendant la relecture n'a rien appris de l'auteur : ni refus, ni échec du réseau. */
    @Test
    fun `leaving the app while the permission is read again is an interruption, not a refusal`() = runBlocking {
        val gateway = KeepGateway()
        val parts = KeepParts(gateway, appScope)
        val asked = CompletableDeferred<Unit>()
        val rendered = keptMedia("oeuvre.jpg", permission = { asked.complete(Unit); awaitCancellation() })
        val job = parts.background.keep(listOf(rendered), from = 0, vault = openVault(gateway), owner = "me") {}
        withTimeout(2_000) { asked.await() }

        parts.background.leaveAll()
        job.join()

        assertThat(parts.announcer.refusals).isEmpty()
        assertThat(rendered.isReleased).isFalse()
        assertThat(parts.announcer.stops.single().problem).isNull()
    }

    @Test
    fun `a permission still there when the code is given keeps the rendering`() = runBlocking {
        val gateway = KeepGateway()
        val parts = KeepParts(gateway, appScope)
        val vault = openVault(gateway)
        val rendered = keptMedia("oeuvre.jpg", permission = { true })

        parts.background.keep(listOf(rendered), from = 0, vault = vault, owner = "me") {}.join()

        assertThat(gateway.created).containsExactly(rendered.clientItemId)
        assertThat(parts.announcer.refusals).isEmpty()
    }

    /** #25158 : sortir avant que la clé de dépôt soit posée ferait redemander le code au prochain ajout. */
    @Test
    fun `the keep waits for the deposit key being stored before it leaves the Kernel`() = runBlocking {
        val gateway = DepositKeepGateway()
        val parts = KeepParts(gateway, appScope)
        val pins = parts.pins.of("me")
        val vault = KernelVault(gateway, HostOpaque(), appScope, depositPins = pins, isPanel = false)
        vault.refresh()
        assertThat(vault.create(KEEP_CODE)).isEqualTo(KernelCreateOutcome.CREATED)

        val job = parts.background.keep(listOf(keptMedia("a.jpg")), from = 0, vault = vault, owner = "me") {}
        until { gateway.inner.created.size == 1 }
        assertThat(gateway.inner.inner.revoked).isEmpty()
        gateway.keyStored.complete(Unit)
        job.join()

        assertThat(pins.read().keys).containsKey("IMAGE")
        assertThat(parts.announcer.kept).hasSize(1)
        until { gateway.inner.inner.revoked.isNotEmpty() }
    }

    @Test
    fun `the keep holds only the keys of the folders it fills`() = runBlocking {
        val gateway = KeepGateway().apply { hold = CompletableDeferred() }
        val parts = KeepParts(gateway, appScope)
        val vault = openVault(gateway)

        val job = parts.background.keep(listOf(keptMedia("a.jpg")), from = 0, vault = vault, owner = "me") {}

        assertThat(vault.isReadable(KernelCategory.IMAGE)).isTrue()
        assertThat(vault.isReadable(KernelCategory.VIDEO)).isFalse()
        assertThat(vault.isReadable(KernelCategory.DOCUMENT)).isFalse()
        assertThat(parts.background.holds(vault)).isTrue()
        gateway.hold?.complete(Unit)
        job.join()
    }

    @Test
    fun `a refusal stops the keep, says what is already kept, and the retry reopens the rest under the same items`() = runBlocking {
        val gateway = KeepGateway(failFrom = 2)
        val parts = KeepParts(gateway, appScope)
        val vault = openVault(gateway)
        val items = listOf(keptMedia("a.jpg"), keptMedia("b.jpg"), keptMedia("c.jpg"))
        val retried = mutableListOf<List<KernelIncoming>>()

        parts.background.keep(items, from = 0, vault = vault, owner = "me") { retried += it }.join()

        val stop = parts.announcer.stops.single()
        assertThat(stop.problem).isEqualTo(KernelProblem.UNAVAILABLE)
        assertThat(stop.kept).isEqualTo(1)
        assertThat(stop.total).isEqualTo(3)
        assertThat(stop.failed).containsExactly("b.jpg", "c.jpg").inOrder()
        assertThat(parts.announcer.kept).isEmpty()
        stop.retry()
        assertThat(retried.single()).containsExactly(items[1], items[2]).inOrder()
        assertThat(retried.single()[0]).isSameInstanceAs(items[1])
        assertThat(items.map { it.source == null }).containsExactly(true, false, false).inOrder()
        until { gateway.inner.revoked.isNotEmpty() }
    }

    @Test
    fun `the app going to the background leaves the Kernel and says the keep was interrupted`() = runBlocking {
        val gateway = KeepGateway().apply { hold = CompletableDeferred() }
        val parts = KeepParts(gateway, appScope)
        val vault = openVault(gateway)
        val items = listOf(keptMedia("a.jpg"), keptMedia("b.jpg"))
        val job = parts.background.keep(items, from = 0, vault = vault, owner = "me") {}

        parts.background.leaveAll()
        job.join()

        val stop = parts.announcer.stops.single()
        assertThat(stop.problem).isNull()
        assertThat(stop.kept).isEqualTo(0)
        assertThat(stop.total).isEqualTo(2)
        until { gateway.inner.revoked.isNotEmpty() }
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
    }

    /**
     * Run 50413236329 : l'arrière-plan arrivé avant que la coroutine de la garde ne démarre l'annulait sans qu'elle passe
     * par son `finally` — la garde ne sortait pas du Kernel, ne disait rien, et le coffre restait tenu.
     */
    @Test
    fun `a keep cut before its work even starts still leaves the Kernel and says so`() = runBlocking {
        val gateway = KeepGateway().apply { hold = CompletableDeferred() }
        val parts = KeepParts(gateway, appScope)
        val vault = openVault(gateway)
        val paused = StandardTestDispatcher()
        val keepScope = CoroutineScope(SupervisorJob() + paused)
        val background = KernelBackgroundKeep(parts.account, parts.announcer, parts.retries, SilentStateEvents, StillForeground, keepScope)
        val items = listOf(keptMedia("a.jpg"), keptMedia("b.jpg"))
        background.keep(items, from = 0, vault = vault, owner = "me") {}

        background.leaveAll()
        paused.scheduler.runCurrent()

        val stop = parts.announcer.stops.single()
        assertThat(stop.kept).isEqualTo(0)
        assertThat(stop.total).isEqualTo(2)
        assertThat(background.holds(vault)).isFalse()
        keepScope.cancel()
    }

    @Test
    fun `a keep cut by the account changing says nothing and offers nothing`() = runBlocking {
        val gateway = KeepGateway().apply { hold = CompletableDeferred() }
        val parts = KeepParts(gateway, appScope)
        val vault = openVault(gateway)
        val retried = mutableListOf<List<KernelIncoming>>()
        val job = parts.background.keep(listOf(keptMedia("a.jpg")), from = 0, vault = vault, owner = "me") { retried += it }

        parts.account.state.value = "someone-else"
        job.join()

        assertThat(parts.announcer.anything).isFalse()
        assertThat(retried).isEmpty()
        until { gateway.inner.revoked.isNotEmpty() }
        assertThat(parts.background.isKeeping).isFalse()
    }

    @Test
    fun `a vault already in a keep is not given a second one`() = runBlocking {
        val gateway = KeepGateway().apply { hold = CompletableDeferred() }
        val parts = KeepParts(gateway, appScope)
        val vault = openVault(gateway)

        val first = parts.background.keep(listOf(keptMedia("a.jpg")), from = 0, vault = vault, owner = "me") {}
        val second = parts.background.keep(listOf(keptMedia("b.jpg")), from = 0, vault = vault, owner = "me") {}

        assertThat(second).isSameInstanceAs(first)
        gateway.hold?.complete(Unit)
        first.join()
        assertThat(gateway.created).hasSize(1)
    }

    /** #26073 — « Réessayer » encore à l'écran quand le compte change : ses médias ne vont pas au suivant. */
    @Test
    fun `trying again under another account gives it nothing`() = runBlocking {
        val gateway = KeepGateway(failFrom = 1)
        val parts = KeepParts(gateway, appScope)
        val item = keptMedia("a.jpg")
        val retried = mutableListOf<List<KernelIncoming>>()
        parts.background.keep(listOf(item), from = 0, vault = openVault(gateway), owner = "me") { retried += it }.join()
        parts.account.state.value = "someone-else"

        parts.announcer.stops.single().retry()

        assertThat(retried).isEmpty()
        assertThat(item.isReleased).isTrue()
    }
}
