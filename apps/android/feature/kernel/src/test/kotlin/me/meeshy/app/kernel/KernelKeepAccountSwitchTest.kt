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
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import me.meeshy.core.kernel.keep.KernelKeepRefusal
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
