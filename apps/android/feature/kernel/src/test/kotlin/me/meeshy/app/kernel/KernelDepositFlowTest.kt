package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.deposit.KernelAccountChanged
import me.meeshy.core.kernel.deposit.KernelCodeReason
import me.meeshy.core.kernel.deposit.KernelDepositBox
import me.meeshy.core.kernel.deposit.KernelDepositDecision
import me.meeshy.core.kernel.deposit.KernelDepositKeyScope
import me.meeshy.core.kernel.deposit.KernelDepositLot
import me.meeshy.core.kernel.deposit.KernelDepositPin
import me.meeshy.core.kernel.deposit.KernelDepositPins
import me.meeshy.core.kernel.service.KernelDepositStarted
import me.meeshy.core.kernel.service.KernelDepositStatus
import me.meeshy.core.kernel.service.KernelDepositingServiceProviding
import me.meeshy.core.kernel.service.KernelSealedDeposit
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelServiceProviding
import me.meeshy.core.kernel.service.KernelStatus
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelDepositor
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelProblem
import me.meeshy.core.kernel.vault.KernelStateEvent
import me.meeshy.core.kernel.vault.KernelVault
import me.meeshy.sdk.model.security.InMemorySecureStore
import me.meeshy.sdk.model.security.SecureStore
import org.junit.After
import org.junit.Test

/**
 * « Ajouter au Kernel » sans code (#25158, § 9.1) : une seule route pour tous les hôtes, le partage et « Réessayer » ; aucune
 * feuille quand tout concorde, et la feuille du code pour tout refus.
 */
class KernelDepositFlowTest {
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val image = KernelDepositBox.generate().publicKey

    @After
    fun tearDown() = appScope.cancel()

    /** La passerelle : l'état qu'elle sert, et ce qu'elle répond à chaque ajout sans code. */
    private inner class Gateway(val inner: KeepGateway = KeepGateway()) : KernelServiceProviding by inner, KernelDepositingServiceProviding {
        val statuses = AtomicInteger(0)
        val calls = CopyOnWriteArrayList<String>()
        @Volatile var vaultId = VAULT
        @Volatile var requiresCode = false
        @Volatile var folders = listOf("IMAGE")
        @Volatile var statusGate: CompletableDeferred<Unit>? = null
        @Volatile var statusError: Exception? = null
        @Volatile var hold: CompletableDeferred<Unit>? = null
        /** Une requête partie ne se rappelle pas : l'annuler n'y change rien. */
        @Volatile var isDeaf = false
        /** Le refus du n-ième ajout sans code, compté depuis 1. */
        @Volatile var refusal: Pair<Int, Exception>? = null
        private val started = AtomicInteger(0)

        override suspend fun status(): KernelStatus {
            statuses.incrementAndGet()
            statusGate?.await()
            statusError?.let { throw it }
            return inner.status().copy(
                state = KernelStatus.State.ACTIVE, ready = true, epoch = 1, vaultId = vaultId,
                deposit = KernelDepositStatus(
                    available = true, requiresCode = requiresCode,
                    folders = folders.map { KernelDepositStatus.Folder(it, KernelDepositKeyScope.keyId(image)) },
                ),
            )
        }

        override suspend fun startDeposit(deposit: KernelSealedDeposit): KernelDepositStarted {
            val rank = started.incrementAndGet()
            calls += "C"
            if (isDeaf) withContext(NonCancellable) { hold?.await() } else hold?.await()
            refusal?.takeIf { it.first == rank }?.let { throw it.second }
            return KernelDepositStarted(deposit.clientItemId, "jeton")
        }

        override suspend fun uploadDepositPart(itemId: String, index: Int, bytes: ByteArray, token: String) {
            calls += "D"
        }

        override suspend fun commitDeposit(itemId: String, token: String) {
            calls += "E"
        }

        override suspend fun abandonDeposit(itemId: String, token: String) {
            calls += "F"
        }
    }

    private class Events : KernelStateEvents {
        val flow = MutableSharedFlow<KernelStateEvent>()
        override val events: Flow<KernelStateEvent> = flow
    }

    private fun pinned(vararg folders: String = arrayOf("IMAGE")): KernelDepositPins = memoryPins().also { pins ->
        pins.of("me").update { KernelDepositPin(VAULT, 1, folders.associateWith { KernelBase64Url.encode(image) }) }
    }

    private suspend fun until(condition: suspend () -> Boolean) = withTimeout(5_000) { while (!condition()) delay(2) }

    private suspend fun KeepParts.ready(): KeepParts = also { withTimeout(5_000) { coordinator.isAvailable.first { it } } }

    private fun photos(count: Int) = (1..count).map { keepRequest("https://cdn.meeshy.me/$it.jpg", "$it.jpg", "image/jpeg") }

    private fun fetcher(count: Int) = MapFetcher((1..count).associate { "https://cdn.meeshy.me/$it.jpg" to KernelKeepFetch.Read(ByteArray(64)) })

    @Test
    fun `tout concorde - l'ajout se fait sans feuille, et le dit`() = runBlocking<Unit> {
        val gateway = Gateway()
        val parts = KeepParts(gateway, appScope, fetcher = fetcher(2), pins = pinned()).ready()

        parts.coordinator.keep(photos(2))

        until { parts.announcer.kept.isNotEmpty() }
        assertThat(parts.announcer.kept.single().map { it.name }).containsExactly("1.jpg", "2.jpg").inOrder()
        assertThat(parts.announcer.kept.single().all { it.isReleased }).isTrue()
        assertThat(parts.announcer.keptWithoutCode).containsExactly(true)
        assertThat(parts.navigator.navigation.value).isNull()
        assertThat(gateway.calls).containsExactly("C", "D", "E", "C", "D", "E").inOrder()
        assertThat(gateway.inner.created).isEmpty()
    }

    /** #22821 : la permission se relit quand l'ajout part, sans code comme avec lui. */
    @Test
    fun `une permission retiree au moment d'ajouter n'envoie rien, et le dit`() = runBlocking<Unit> {
        val gateway = Gateway()
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()
        val rendered = keptMedia("oeuvre.jpg", permission = { false })
        val mine = keptMedia("a.jpg")

        parts.coordinator.resumer(listOf(rendered, mine))

        until { parts.announcer.kept.isNotEmpty() }
        assertThat(parts.announcer.kept.single()).containsExactly(mine)
        assertThat(parts.announcer.refusedNames).containsExactly("oeuvre.jpg")
        assertThat(rendered.isReleased).isTrue()
        assertThat(gateway.calls).containsExactly("C", "D", "E").inOrder()
    }

    @Test
    fun `une permission que le reseau cache n'envoie rien, et Reessayer garde le rendu`() = runBlocking<Unit> {
        val gateway = Gateway()
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()
        val rendered = keptMedia("oeuvre.jpg", permission = permissionReadLater())

        parts.coordinator.resumer(listOf(rendered))

        until { parts.announcer.stops.isNotEmpty() }
        assertThat(gateway.calls).isEmpty()
        assertThat(parts.announcer.refusals).isEmpty()
        assertThat(rendered.isReleased).isFalse()
        parts.announcer.stops.single().retry()
        until { parts.announcer.kept.isNotEmpty() }
        assertThat(parts.announcer.kept.single()).containsExactly(rendered)
    }

    @Test
    fun `un partage se garde sans feuille, ses copies se liberent sans attendre la fin de l'envoi`() = runBlocking<Unit> {
        val gateway = Gateway().apply { folders = listOf("DOCUMENT"); hold = CompletableDeferred() }
        val parts = KeepParts(gateway, appScope, pins = pinned("DOCUMENT")).ready()

        assertThat(parts.coordinator.keepShared(emptyList(), "https://meeshy.me/a-lire")).isTrue()

        until { gateway.calls.isNotEmpty() }
        withTimeout(5_000) { parts.coordinator.isPreparing.first { !it } }
        assertThat(parts.announcer.anything).isFalse()
        gateway.hold?.complete(Unit)
        until { parts.announcer.kept.isNotEmpty() }
        assertThat(parts.navigator.navigation.value).isNull()
    }

    @Test
    fun `un appareil sans cle montre la feuille, sans interroger la passerelle`() = runBlocking<Unit> {
        val gateway = Gateway()
        val parts = KeepParts(gateway, appScope, fetcher = fetcher(1)).ready()
        val read = gateway.statuses.get()

        parts.coordinator.keep(photos(1))

        until { parts.navigator.navigation.value == KernelKeepNavigation.SHEET }
        assertThat(gateway.statuses.get()).isEqualTo(read)
        assertThat(gateway.calls).isEmpty()
        assertThat(parts.coordinator.take()?.items?.map { it.name }).containsExactly("1.jpg")
    }

    @Test
    fun `reglage active - la feuille, aucun appel de depot, pas meme pour renoncer`() = runBlocking<Unit> {
        val gateway = Gateway().apply { refusal = 1 to IOException("coupure") }
        val parts = KeepParts(gateway, appScope, fetcher = fetcher(1), pins = pinned()).ready()
        val item = keptMedia("a.jpg")
        parts.coordinator.resumer(listOf(item))
        until { parts.announcer.stops.isNotEmpty() }
        gateway.calls.clear()
        parts.pins.of("me").update { it.requiringCode() }
        val read = gateway.statuses.get()

        parts.announcer.stops.single().retry()

        assertThat(parts.navigator.navigation.value).isEqualTo(KernelKeepNavigation.SHEET)
        parts.retries.discard(listOf(item), "me")
        delay(50)
        assertThat(gateway.calls).isEmpty()
        assertThat(gateway.statuses.get()).isEqualTo(read)
    }

    @Test
    fun `le 429 du troisieme sur cinq envoie les trois derniers au code, plus aucun depot ne part`() = runBlocking<Unit> {
        val gateway = Gateway().apply { refusal = 3 to KernelServiceError.Server(429) }
        val parts = KeepParts(gateway, appScope, fetcher = fetcher(5), pins = pinned()).ready()

        parts.coordinator.keep(photos(5))

        until { parts.navigator.navigation.value == KernelKeepNavigation.SHEET }
        val rest = checkNotNull(parts.coordinator.take()).items
        assertThat(rest.map { it.name }).containsExactly("3.jpg", "4.jpg", "5.jpg").inOrder()
        assertThat(gateway.calls.count { it == "C" }).isEqualTo(3)
        assertWithMessage("un refus ne s'annonce pas").that(parts.announcer.anything).isFalse()

        val vault = KernelVault(gateway, HostOpaque(), appScope, isPanel = false)
        assertThat(vault.create(KEEP_CODE)).isEqualTo(KernelCreateOutcome.CREATED)
        parts.background.keep(rest, from = 0, vault = vault, owner = "me", retry = parts.coordinator.resumer).join()
        assertThat(gateway.inner.created).hasSize(3)
        assertThat(gateway.calls.count { it == "C" }).isEqualTo(3)
    }

    @Test
    fun `le code exige par la passerelle se retient, le lot suivant n'essaie plus`() = runBlocking<Unit> {
        val gateway = Gateway().apply { refusal = 1 to KernelServiceError.DepositCodeRequired }
        val parts = KeepParts(gateway, appScope, fetcher = fetcher(1), pins = pinned()).ready()

        parts.coordinator.keep(photos(1))

        until { parts.navigator.navigation.value == KernelKeepNavigation.SHEET }
        assertThat(parts.pins.of("me").read().setting.requiresCode).isTrue()
        gateway.calls.clear()
        parts.coordinator.resumer(listOf(keptMedia("b.jpg")))
        delay(50)
        assertThat(gateway.calls).isEmpty()
    }

    @Test
    fun `un Kernel plein se dit plein, sans demander le code`() = runBlocking<Unit> {
        val gateway = Gateway().apply { refusal = 1 to KernelServiceError.VaultFull }
        val parts = KeepParts(gateway, appScope, fetcher = fetcher(1), pins = pinned()).ready()

        parts.coordinator.keep(photos(1))

        until { parts.announcer.stops.isNotEmpty() }
        assertThat(parts.announcer.stops.single().problem).isEqualTo(KernelProblem.FULL)
        assertThat(parts.navigator.navigation.value).isNull()
    }

    @Test
    fun `une coupure propose de reessayer, et la reprise finit sans code`() = runBlocking<Unit> {
        val gateway = Gateway().apply { refusal = 2 to IOException("coupure") }
        val parts = KeepParts(gateway, appScope, fetcher = fetcher(3), pins = pinned()).ready()
        parts.coordinator.keep(photos(3))
        until { parts.announcer.stops.isNotEmpty() }
        val stop = parts.announcer.stops.single()
        assertThat(listOf(stop.problem, stop.kept, stop.total)).containsExactly(KernelProblem.GENERIC, 1, 3).inOrder()
        assertThat(stop.failed).containsExactly("2.jpg", "3.jpg").inOrder()

        stop.retry()
        stop.retry()

        until { parts.announcer.kept.isNotEmpty() }
        assertThat(parts.announcer.kept.single().map { it.name }).containsExactly("2.jpg", "3.jpg").inOrder()
        assertThat(gateway.calls.count { it == "E" }).isEqualTo(3)
        assertThat(parts.navigator.navigation.value).isNull()
    }

    /** Un lot de vidéos ne tient en clair que ce qui lui reste à garder (#24643). */
    @Test
    fun `chaque element garde rend ses octets avant la fin du lot, le toast ne tient que le reste`() = runBlocking<Unit> {
        val gateway = Gateway().apply { refusal = 3 to IOException("coupure") }
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()
        val items = listOf(keptMedia("1.jpg"), keptMedia("2.jpg"), keptMedia("3.jpg"))

        parts.coordinator.resumer(items)

        until { parts.announcer.stops.isNotEmpty() }
        assertThat(items.map { it.source == null }).containsExactly(true, true, false).inOrder()
        parts.announcer.stops.single().retry()
        until { parts.announcer.kept.isNotEmpty() }
        assertThat(items.all { it.source == null }).isTrue()
    }

    @Test
    fun `ce que le code a commence se reprend par le code, meme avec une cle prouvee`() = runBlocking<Unit> {
        val gateway = Gateway(KeepGateway(failFrom = 1))
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()
        val item = keptMedia("a.jpg")
        val vault = KernelVault(gateway, HostOpaque(), appScope, isPanel = false)
        vault.create(KEEP_CODE)
        parts.background.keep(listOf(item), from = 0, vault = vault, owner = "me", retry = parts.coordinator.resumer).join()

        parts.announcer.stops.single().retry()

        assertThat(parts.navigator.navigation.value).isEqualTo(KernelKeepNavigation.SHEET)
        assertThat(gateway.calls).isEmpty()
    }

    @Test
    fun `le compte qui change arrete l'ajout sans un mot`() = runBlocking<Unit> {
        val gateway = Gateway().apply { hold = CompletableDeferred() }
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()
        val item = keptMedia("a.jpg")
        parts.coordinator.resumer(listOf(item))
        until { gateway.calls.isNotEmpty() }

        parts.account.state.value = "elle"

        until { item.isReleased }
        assertThat(parts.announcer.anything).isFalse()
        assertThat(gateway.calls).containsExactly("C")
    }

    @Test
    fun `fermer la feuille d'un lot refuse retire ce qui etait parti sans code`() = runBlocking<Unit> {
        val gateway = Gateway()
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()
        val items = listOf(keptMedia("a.jpg"))
        val refusing = object : KernelDepositingServiceProviding by gateway {
            override suspend fun commitDeposit(itemId: String, token: String) = throw KernelServiceError.Server(500)
        }
        KernelDepositor(refusing).deposit(items.single(), parts.pins.of("me").read())
        gateway.calls.clear()

        parts.retries.discard(items, "me")

        until { gateway.calls.isNotEmpty() }
        assertThat(gateway.calls).containsExactly("F")
        assertThat(items.single().isReleased).isTrue()
    }

    // La même pièce, demandée deux fois

    /** Un ajout de « a.jpg » en route, retenu par la passerelle. */
    private suspend fun KeepParts.adding(gateway: Gateway): KernelIncoming = keptMedia("a.jpg").also { item ->
        coordinator.resumer(listOf(item))
        until { gateway.calls.isNotEmpty() }
    }

    private fun Gateway.starts() = calls.count { it == "C" }

    @Test
    fun `la meme piece touchee deux fois pendant l'envoi ne part qu'une fois, et le geste se redit`() = runBlocking<Unit> {
        val gateway = Gateway().apply { hold = CompletableDeferred() }
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()
        val first = parts.adding(gateway)
        assertThat(parts.announcer.adds.get()).isEqualTo(1)
        val again = keptMedia("a.jpg")

        parts.coordinator.resumer(listOf(again))

        until { parts.announcer.adds.get() == 2 }
        assertWithMessage("la copie oublie ses clés").that(again.isReleased).isTrue()
        assertWithMessage("celle qui part garde les siennes").that(first.isReleased).isFalse()
        gateway.hold?.complete(Unit)
        until { parts.announcer.kept.isNotEmpty() }
        delay(50)
        assertThat(gateway.starts()).isEqualTo(1)
        assertThat(parts.announcer.kept).hasSize(1)
    }

    @Test
    fun `un lot dont une piece part deja n'ajoute que les autres`() = runBlocking<Unit> {
        val gateway = Gateway().apply { hold = CompletableDeferred() }
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()
        parts.adding(gateway)
        val batch = listOf(keptMedia("a.jpg"), keptMedia("b.jpg"))

        parts.coordinator.resumer(batch)

        until { gateway.starts() == 2 }
        gateway.hold?.complete(Unit)
        until { parts.announcer.kept.size == 2 }
        assertThat(parts.announcer.kept.flatten().map { it.name }).containsExactly("a.jpg", "b.jpg")
        assertThat(gateway.starts()).isEqualTo(2)
    }

    @Test
    fun `la meme photo partagee deux fois pendant l'envoi ne part qu'une fois`() = runBlocking<Unit> {
        val gateway = Gateway().apply { hold = CompletableDeferred() }
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()
        val shared = { KernelSharedFile("plage.jpg", "image/jpeg", 8, piece = "content://media/external/images/media/7") { ByteArray(8).inputStream() } }
        assertThat(parts.coordinator.keepShared(listOf(shared()), null)).isTrue()
        until { gateway.starts() == 1 && !parts.coordinator.isPreparing.value }

        assertThat(parts.coordinator.keepShared(listOf(shared()), null)).isTrue()

        until { parts.announcer.adds.get() == 2 && !parts.coordinator.isPreparing.value }
        assertThat(gateway.starts()).isEqualTo(1)
    }

    @Test
    fun `la meme piece redemandee pendant que Reessayer attend ne se garde qu'une fois`() = runBlocking<Unit> {
        val gateway = Gateway().apply { refusal = 1 to IOException() }
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()
        val stopped = keptMedia("a.jpg")
        parts.coordinator.resumer(listOf(stopped))
        until { parts.announcer.stops.size == 1 }

        parts.coordinator.resumer(listOf(keptMedia("a.jpg")))

        until { parts.announcer.kept.size == 1 }
        assertWithMessage("Réessayer ne se propose plus").that(parts.announcer.withdrawals.get()).isEqualTo(1)
        assertWithMessage("la copie remplacée oublie ses clés").that(stopped.isReleased).isTrue()
        parts.announcer.stops.single().retry()
        delay(100)
        assertThat(gateway.calls.count { it == "E" }).isEqualTo(1)
    }

    @Test
    fun `d'un lot qui attend, seule la piece redemandee part, Reessayer nomme et reprend les autres`() = runBlocking<Unit> {
        val gateway = Gateway().apply { refusal = 2 to IOException() }
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()
        parts.coordinator.resumer(listOf(keptMedia("a.jpg"), keptMedia("b.jpg"), keptMedia("c.jpg")))
        until { parts.announcer.stops.size == 1 }

        parts.coordinator.resumer(listOf(keptMedia("b.jpg")))

        until { parts.announcer.kept.size == 1 }
        val left = parts.announcer.stops[1]
        assertThat(left.failed).containsExactly("c.jpg")
        assertThat(left.kept to left.total).isEqualTo(1 to 2)
        left.retry()
        until { parts.announcer.kept.size == 2 }
        assertThat(parts.announcer.kept.flatten().map { it.name }).containsExactly("b.jpg", "c.jpg").inOrder()
    }

    @Test
    fun `deux medias sans identite partent tous les deux`() = runBlocking<Unit> {
        val gateway = Gateway().apply { folders = listOf("DOCUMENT"); hold = CompletableDeferred() }
        val parts = KeepParts(gateway, appScope, pins = pinned("DOCUMENT")).ready()

        repeat(2) { rank ->
            assertThat(parts.coordinator.keepShared(emptyList(), "une note")).isTrue()
            until { gateway.starts() == rank + 1 && !parts.coordinator.isPreparing.value }
        }
    }

    @Test
    fun `une fois gardee, la meme piece s'ajoute de nouveau`() = runBlocking<Unit> {
        val gateway = Gateway()
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()

        repeat(2) { rank ->
            parts.coordinator.resumer(listOf(keptMedia("a.jpg")))
            until { parts.announcer.kept.size == rank + 1 }
        }

        assertThat(gateway.calls.count { it == "E" }).isEqualTo(2)
    }

    @Test
    fun `la piece qu'un autre compte ajoutait n'arrete pas celle du suivant`() = runBlocking<Unit> {
        val gateway = Gateway().apply { hold = CompletableDeferred() }
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()
        parts.pins.of("elle").update { parts.pins.of("me").read() }
        parts.adding(gateway)

        parts.account.state.value = "elle"
        parts.coordinator.resumerFor("elle")(listOf(keptMedia("a.jpg")))

        until { gateway.starts() == 2 }
    }

    /** « me » s'en va et revient avant que son envoi coupé n'ait fini : il ne compte plus, la même pièce repart. */
    @Test
    fun `la piece d'un ajout coupe par un aller-retour de compte repart`() = runBlocking<Unit> {
        val gateway = Gateway().apply { hold = CompletableDeferred(); isDeaf = true }
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()
        val cut = keptMedia("a.jpg")
        parts.coordinator.resumer(listOf(cut))
        until { gateway.starts() == 1 }

        parts.account.state.value = "elle"
        until { cut.isReleased }
        parts.account.state.value = "me"
        parts.coordinator.resumer(listOf(keptMedia("a.jpg")))

        until { gateway.starts() == 2 }
        gateway.hold?.complete(Unit)
        until { parts.announcer.kept.size == 1 }
    }

    @Test
    fun `la piece d'une garde sous le code coupee par un aller-retour de compte repart`() = runBlocking<Unit> {
        val gateway = Gateway()
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()
        val vault = KernelVault(gateway, HostOpaque(), appScope, isPanel = false)
        assertThat(vault.create(KEEP_CODE)).isEqualTo(KernelCreateOutcome.CREATED)
        gateway.inner.hold = CompletableDeferred()
        gateway.inner.isDeaf = true
        val keeping = parts.background.keep(listOf(keptMedia("a.jpg")), from = 0, vault = vault, owner = "me", retry = parts.coordinator.resumer)
        until { gateway.inner.asked.get() == 1 }

        parts.account.state.value = "elle"
        until { !vault.isOpen }
        parts.account.state.value = "me"
        parts.coordinator.resumer(listOf(keptMedia("a.jpg")))

        until { gateway.starts() == 1 }
        gateway.inner.hold?.complete(Unit)
        keeping.join()
    }

    @Test
    fun `la piece que le code garde encore ne repart pas sans code`() = runBlocking<Unit> {
        val gateway = Gateway()
        val parts = KeepParts(gateway, appScope, pins = pinned()).ready()
        val vault = KernelVault(gateway, HostOpaque(), appScope, isPanel = false)
        assertThat(vault.create(KEEP_CODE)).isEqualTo(KernelCreateOutcome.CREATED)
        gateway.inner.hold = CompletableDeferred()
        val keeping = parts.background.keep(listOf(keptMedia("a.jpg")), from = 0, vault = vault, owner = "me", retry = parts.coordinator.resumer)

        parts.coordinator.resumer(listOf(keptMedia("a.jpg")))

        until { parts.announcer.adds.get() == 1 }
        gateway.inner.hold?.complete(Unit)
        keeping.join()
        assertThat(gateway.calls).isEmpty()
        assertThat(gateway.inner.created).hasSize(1)
    }

    @Test
    fun `sous le pave du code, rien ne s'annonce`() = runBlocking<Unit> {
        val parts = KeepParts(Gateway(), appScope).ready()

        parts.coordinator.resumer(listOf(keptMedia("a.jpg")))

        until { parts.navigator.navigation.value == KernelKeepNavigation.SHEET }
        assertThat(parts.announcer.adds.get()).isEqualTo(0)
    }

    // La fraîcheur de l'état

    private val lot = KernelDepositLot(setOf("IMAGE"))

    @Test
    fun `un etat de moins de trente secondes sert, un plus vieux se relit`() = runBlocking<Unit> {
        val gateway = Gateway()
        val now = AtomicLong(1_000_000)
        val router = KernelDepositRouter(gateway, pinned(), FakeKeepAccount(), SilentStateEvents, { now.get() }, appScope)

        repeat(2) { assertThat(router.decide("me", lot)).isInstanceOf(KernelDepositDecision.Deposit::class.java) }
        now.addAndGet(29_999)
        router.decide("me", lot)
        assertThat(gateway.statuses.get()).isEqualTo(1)

        now.addAndGet(1)
        router.decide("me", lot)
        assertThat(gateway.statuses.get()).isEqualTo(2)
    }

    @Test
    fun `un kernel-state dement l'etat en memoire`() = runBlocking<Unit> {
        val gateway = Gateway()
        val events = Events()
        val router = KernelDepositRouter(gateway, pinned(), FakeKeepAccount(), events, { 1_000 }, appScope)
        until { events.flow.subscriptionCount.value > 0 }
        router.decide("me", lot)

        events.flow.emit(KernelStateEvent("deposit-setting-changed", null))
        until { router.decide("me", lot).let { gateway.statuses.get() == 2 } }
    }

    @Test
    fun `un etat en memoire qui demanderait le code se relit d'abord - la cle vient d'etre posee`() = runBlocking<Unit> {
        val gateway = Gateway().apply { folders = emptyList() }
        val router = KernelDepositRouter(gateway, pinned(), FakeKeepAccount(), SilentStateEvents, { 1_000 }, appScope)
        router.read("me")
        gateway.folders = listOf("IMAGE")

        assertThat(router.decide("me", lot)).isInstanceOf(KernelDepositDecision.Deposit::class.java)
    }

    @Test
    fun `illisible, l'etat en memoire sert s'il existe, sinon le code`() = runBlocking<Unit> {
        val gateway = Gateway()
        val now = AtomicLong(1_000)
        val router = KernelDepositRouter(gateway, pinned(), FakeKeepAccount(), SilentStateEvents, { now.get() }, appScope)
        gateway.statusError = IOException("hors ligne")
        assertThat(router.decide("me", lot)).isInstanceOf(KernelDepositDecision.Code::class.java)

        gateway.statusError = null
        router.decide("me", lot)
        now.addAndGet(60_000)
        gateway.statusError = IOException("hors ligne")
        assertThat(router.decide("me", lot)).isInstanceOf(KernelDepositDecision.Deposit::class.java)
    }

    @Test
    fun `un etat qui ne vient pas en trois secondes mene au code`() = runBlocking<Unit> {
        val gateway = Gateway().apply { statusGate = CompletableDeferred() }
        val router = KernelDepositRouter(gateway, pinned(), FakeKeepAccount(), SilentStateEvents, { 1_000 }, appScope)

        assertThat(withTimeout(10_000) { router.decide("me", lot) }).isInstanceOf(KernelDepositDecision.Code::class.java)
    }

    @Test
    fun `un autre coffre efface les cles, sauf si l'epingle a change pendant la lecture`() = runBlocking<Unit> {
        val gateway = Gateway().apply { vaultId = "f".repeat(24) }
        val pins = pinned()
        val router = KernelDepositRouter(gateway, pins, FakeKeepAccount(), SilentStateEvents, { 1_000 }, appScope)
        assertThat(router.decide("me", lot)).isInstanceOf(KernelDepositDecision.Code::class.java)
        assertThat(pins.of("me").read().keys).isEmpty()

        gateway.statusGate = CompletableDeferred()
        val reading = appScope.launch { router.read("me") }
        until { gateway.statuses.get() == 2 }
        pins.of("me").update { KernelDepositPin(VAULT, 1, mapOf("IMAGE" to KernelBase64Url.encode(image))) }
        gateway.statusGate?.complete(Unit)
        reading.join()
        assertThat(pins.of("me").read().keys).hasSize(1)
    }

    /** L'appareil refuse d'écrire : l'ancienne épingle ne sert plus, même sous un état récent, et rien ne se relit pour le savoir. */
    @Test
    fun `une epingle que l'appareil refuse d'ecrire mene au code`() = runBlocking<Unit> {
        val gateway = Gateway()
        var refuses = false
        val memory = InMemorySecureStore()
        val pins = KernelDepositPins(object : SecureStore by memory {
            override fun put(key: String, value: String, account: String?) = !refuses && memory.put(key, value, account)
        })
        pins.of("me").update { KernelDepositPin(VAULT, 1, mapOf("IMAGE" to KernelBase64Url.encode(image))) }
        val router = KernelDepositRouter(gateway, pins, FakeKeepAccount(), SilentStateEvents, { 1_000 }, appScope)
        assertThat(router.decide("me", lot)).isInstanceOf(KernelDepositDecision.Deposit::class.java)

        refuses = true
        pins.of("me").update { it.copy(setting = it.setting.copy(version = 2)) }

        assertThat(router.decide("me", lot)).isEqualTo(KernelDepositDecision.Code(KernelCodeReason.CODE_REQUIRED))
        assertThat(gateway.statuses.get()).isEqualTo(1)
    }

    @Test
    fun `l'etat rendu apres un changement de compte ne touche pas l'epingle du premier`() = runBlocking<Unit> {
        val gateway = Gateway().apply { statusGate = CompletableDeferred() }
        val pins = pinned()
        val account = FakeKeepAccount()
        val before = pins.of("me").read()
        val router = KernelDepositRouter(gateway, pins, account, SilentStateEvents, { 1_000 }, appScope)
        val reading = appScope.async { runCatching { router.read("me") } }
        until { gateway.statuses.get() == 1 }

        account.state.value = "elle"
        gateway.vaultId = "f".repeat(24)
        gateway.requiresCode = true
        gateway.statusGate?.complete(Unit)

        assertThat(reading.await().exceptionOrNull()).isInstanceOf(KernelAccountChanged::class.java)
        assertThat(pins.of("me").read()).isEqualTo(before)
    }

    @Test
    fun `l'etat d'un compte ne juge pas l'autre`() = runBlocking<Unit> {
        val gateway = Gateway()
        val pins = pinned()
        pins.of("elle").update { pins.of("me").read() }
        val account = FakeKeepAccount()
        val router = KernelDepositRouter(gateway, pins, account, SilentStateEvents, { 1_000 }, appScope)
        router.decide("me", lot)

        account.state.value = "elle"
        router.decide("elle", lot)

        assertThat(gateway.statuses.get()).isEqualTo(2)
    }

    private companion object {
        const val VAULT = "0123456789abcdef01234567"
    }
}
