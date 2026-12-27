package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import me.meeshy.core.kernel.deposit.KernelDepositPin
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.opaque.KernelOpaqueClient
import me.meeshy.core.kernel.vault.KernelCreateOutcome
import me.meeshy.core.kernel.vault.KernelPhase
import me.meeshy.core.kernel.vault.KernelUnlockOutcome
import me.meeshy.core.kernel.vault.KernelVault
import org.junit.After
import org.junit.Before
import org.junit.Test

/** Le compte change pendant que la feuille « Ajouter au Kernel » est ouverte (#25158) : son lot n'entre jamais chez le suivant. */
@OptIn(ExperimentalCoroutinesApi::class)
class KernelKeepAccountSwitchTest {
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val gateway = KeepGateway()
    private val parts = KeepParts(gateway, appScope)
    private val item = keptMedia("plage.jpg")

    @Before
    fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After
    fun tearDown() {
        appScope.cancel()
        Dispatchers.resetMain()
    }

    private suspend fun until(condition: () -> Boolean) = withTimeout(5_000) { while (!condition()) delay(2) }

    /** La feuille de « me », ouverte sur la porte d'un Kernel que [KEEP_CODE] ouvre — celui du compte suivant aussi. */
    private suspend fun openSheet(): KernelKeepViewModel {
        val setup = KernelVault(gateway, HostOpaque(), appScope)
        setup.refresh()
        assertThat(setup.create(KEEP_CODE)).isEqualTo(KernelCreateOutcome.CREATED)
        setup.leave().join()
        parts.coordinator.present(KernelKeepBatch(listOf(item), "me"))
        return parts.viewModel().also { sheet -> until { vaultOf(sheet)?.state?.value?.phase is KernelPhase.Locked } }
    }

    private fun vaultOf(sheet: KernelKeepViewModel) = (sheet.host.value as? KernelHost.Ready)?.vault

    private suspend fun nothingWasKept() {
        delay(100)
        assertThat(gateway.created).isEmpty()
        assertThat(parts.announcer.anything).isFalse()
    }

    @Test
    fun `le code du compte suivant n'y range pas le lot du premier`() = runBlocking<Unit> {
        val sheet = openSheet()

        parts.account.state.value = "elle"
        sheet.unlock(KEEP_CODE, null)

        val handedOff = sheet.handOff()

        nothingWasKept()
        assertWithMessage("la feuille ne remet rien").that(handedOff).isFalse()
    }

    @Test
    fun `la feuille se vide, donc se ferme, et le lot oublie ses cles`() = runBlocking<Unit> {
        val sheet = openSheet()

        parts.account.state.value = "elle"

        until { sheet.items.value.isEmpty() }
        assertThat(item.isReleased).isTrue()
    }

    @Test
    fun `le compte qui change entre le code et la remise ne garde rien`() = runBlocking<Unit> {
        val sheet = openSheet()
        val vault = checkNotNull(vaultOf(sheet))
        assertThat(sheet.unlock(KEEP_CODE, null)).isEqualTo(KernelUnlockOutcome.Opened)

        parts.account.state.value = "elle"

        assertThat(sheet.handOff()).isFalse()
        until { vault.state.value.phase !is KernelPhase.Open }
        nothingWasKept()
    }

    @Test
    fun `une feuille ouverte apres le changement de compte ne prend pas le lot du premier`() = runBlocking<Unit> {
        val paused = StandardTestDispatcher()
        val held = KeepParts(gateway, CoroutineScope(SupervisorJob() + paused))
        held.coordinator.present(KernelKeepBatch(listOf(item), "me"))
        paused.scheduler.runCurrent()

        held.account.state.value = "elle"

        assertThat(held.viewModel().items.value).isEmpty()
        assertThat(item.isReleased).isTrue()
    }

    @Test
    fun `une lecture refusee au premier compte ne se relance pas chez le suivant`() = runBlocking<Unit> {
        val fetcher = SequenceFetcher(listOf(KernelKeepFetch.Refused(KernelKeepRefusal.UNREACHABLE), KernelKeepFetch.Read(ByteArray(8))))
        val reading = KeepParts(gateway, appScope, fetcher = fetcher)
        until { reading.coordinator.isAvailable.value }
        reading.coordinator.keep(listOf(keepRequest("https://cdn.meeshy.me/a.jpg")))
        until { reading.announcer.refusals.isNotEmpty() && !reading.coordinator.isPreparing.value }

        reading.account.state.value = "elle"
        until { reading.coordinator.isAvailable.value }
        reading.announcer.retries.single()()

        delay(100)
        assertThat(fetcher.urls).hasSize(1)
        assertThat(reading.navigator.navigation.value).isNull()
    }

    /** Le client OPAQUE se charge à la première ouverture : il répond quand le témoin complète [answer]. */
    private class SlowClients : KernelClientProviding {
        val answer = CompletableDeferred<KernelOpaqueClient>()
        val asked = CompletableDeferred<Unit>()

        override suspend fun client(): KernelOpaqueClient {
            asked.complete(Unit)
            return answer.await()
        }
    }

    private fun slowSheet(clients: SlowClients, served: DepositKeepGateway): Pair<KernelKeepViewModel, KeepParts> {
        val held = KeepParts(served, CoroutineScope(SupervisorJob() + StandardTestDispatcher()), clients = clients)
        held.pins.of("me").update { pinOfMe }
        held.coordinator.present(KernelKeepBatch(listOf(item), "me"))
        return held.viewModel() to held
    }

    private val pinOfMe = KernelDepositPin("f".repeat(24), 1, mapOf("IMAGE" to "cle-de-me"))

    @Test
    fun `le client rendu apres le changement de compte n'ouvre aucun coffre, et l'epingle du premier reste`() = runBlocking<Unit> {
        val clients = SlowClients()
        gateway.inner.hasVault = true
        val (sheet, held) = slowSheet(clients, DepositKeepGateway(gateway))
        clients.asked.await()

        held.account.state.value = "elle"
        clients.answer.complete(HostOpaque())
        delay(100)

        assertThat(sheet.host.value).isEqualTo(KernelHost.Probing)
        assertThat(held.pins.of("me").read()).isEqualTo(pinOfMe)
    }

    @Test
    fun `le client rendu au meme compte ouvre le coffre`() = runBlocking<Unit> {
        val clients = SlowClients()
        gateway.inner.hasVault = true
        val (sheet, _) = slowSheet(clients, DepositKeepGateway(gateway))
        clients.asked.await()

        clients.answer.complete(HostOpaque())

        until { vaultOf(sheet)?.state?.value?.phase is KernelPhase.Locked }
    }

    /** Le Kernel d'« elle » n'est pas celui de « me » : jugée sur lui, l'épingle de « me » s'effacerait. */
    private suspend fun assertThePinStays(served: DepositKeepGateway, held: KeepParts, pin: KernelDepositPin, answer: CompletableDeferred<Unit>) {
        held.account.state.value = "elle"
        served.vaultId = "f".repeat(24)
        answer.complete(Unit)
        delay(100)
        assertThat(held.pins.of("me").read()).isEqualTo(pin)
    }

    private fun pinned(served: DepositKeepGateway): Pair<KeepParts, KernelDepositPin> {
        gateway.inner.hasVault = true
        val pin = KernelDepositPin(DepositKeepGateway.VAULT_ID, 1, mapOf("IMAGE" to "cle-de-me"))
        return KeepParts(served, appScope).also { it.pins.of("me").update { pin } } to pin
    }

    @Test
    fun `un essai du code qui revient apres le changement de compte n'efface pas l'epingle du premier`() = runBlocking<Unit> {
        val served = DepositKeepGateway(gateway).apply { unlockHold = CompletableDeferred() }
        val (held, pin) = pinned(served)
        held.coordinator.present(KernelKeepBatch(listOf(item), "me"))
        val sheet = held.viewModel()
        until { vaultOf(sheet)?.state?.value?.phase is KernelPhase.Locked }
        val trying = appScope.launch { sheet.unlock(KEEP_CODE, null) }
        until { served.unlocks.get() == 1 }

        val before = served.statuses.get()
        assertThePinStays(served, held, pin, checkNotNull(served.unlockHold))

        trying.join()
        assertWithMessage("l'etat s'est bien relu sous le second compte").that(served.statuses.get()).isGreaterThan(before)
        assertThat(held.pins.of("me").read()).isEqualTo(pin)
    }

    @Test
    fun `l'ecran du Kernel dont l'etat revient apres le changement de compte se relit pour le second, et l'epingle du premier reste`() = runBlocking<Unit> {
        val served = DepositKeepGateway(gateway).apply { statusHold = CompletableDeferred() }
        // L'écran a sa passerelle à lui : la lecture attendue est la sienne, jamais celle d'un autre hôte du compte.
        val (held, pin) = pinned(DepositKeepGateway(gateway))
        val screen = KernelViewModel(served, HostClients(), SilentStateEvents, StillForeground, appScope, SystemKernelClock(), held.pins, held.account)
        until { served.statuses.get() > 0 }

        assertThePinStays(served, held, pin, checkNotNull(served.statusHold))

        fun vault() = (screen.host.value as? KernelHost.Ready)?.vault
        until { vault()?.state?.value?.phase is KernelPhase.Failed }
        assertThat(held.pins.of("me").read()).isEqualTo(pin)

        val first = vault()
        screen.retry()

        until { vault()?.state?.value?.phase is KernelPhase.Locked }
        assertWithMessage("le coffre du premier compte ne sert plus").that(vault()).isNotSameInstanceAs(first)
        assertThat(held.pins.of("me").read()).isEqualTo(pin)
    }

    @Test
    fun `la garde deja remise s'arrete avec son compte, sans un mot`() = runBlocking<Unit> {
        val sheet = openSheet()
        gateway.hold = CompletableDeferred()
        sheet.unlock(KEEP_CODE, null)
        assertThat(sheet.handOff()).isTrue()

        parts.account.state.value = "elle"

        until { item.isReleased }
        gateway.hold?.complete(Unit)
        nothingWasKept()
    }
}
