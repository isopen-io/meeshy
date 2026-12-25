package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.sdk.net.InMemoryServedKernelMemory
import org.junit.After
import org.junit.Before
import org.junit.Test

/** #23919 — l'entrée du Kernel se montre depuis ce qu'on sait déjà du serveur, et se revalide en silence. */
@OptIn(ExperimentalCoroutinesApi::class)
class KernelEntryViewModelTest {

    @Before
    fun setUp() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After
    fun tearDown() = Dispatchers.resetMain()

    @Test
    fun `after a first visit, the entry shows offline`() {
        val memory = InMemoryServedKernelMemory()
        assertThat(KernelEntryViewModel(HostGateway(), HostClients(), memory).isShown.value).isTrue()

        val offline = HostGateway().apply { statusFailure = IOException("hors ligne") }

        assertThat(KernelEntryViewModel(offline, HostClients(), memory).isShown.value).isTrue()
    }

    @Test
    fun `a known verdict never waits for the server`() {
        val gateway = HostGateway().apply { holdNextStatus() }

        val viewModel = KernelEntryViewModel(gateway, HostClients(), InMemoryServedKernelMemory(initial = true))

        assertThat(gateway.statusHeld).isTrue()
        assertThat(viewModel.isShown.value).isTrue()
    }

    @Test
    fun `an unknown server shows nothing until it answers, and an outage teaches nothing`() {
        val memory = InMemoryServedKernelMemory()
        val gateway = HostGateway().apply { statusFailure = KernelServiceError.Server(502) }

        assertThat(KernelEntryViewModel(gateway, HostClients(), memory).isShown.value).isFalse()
        assertThat(memory.isServed()).isFalse()
    }

    @Test
    fun `a server that stopped serving the Kernel hides the entry and is forgotten`() {
        val memory = InMemoryServedKernelMemory(initial = true)
        val gateway = HostGateway().apply { statusFailure = KernelServiceError.Unavailable }

        assertThat(KernelEntryViewModel(gateway, HostClients(), memory).isShown.value).isFalse()
        assertThat(memory.isServed()).isFalse()
    }

    @Test
    fun `a build without the client never shows the entry, whatever the server serves`() {
        val memory = InMemoryServedKernelMemory(initial = true)

        assertThat(KernelEntryViewModel(HostGateway(), NoClient, memory).isShown.value).isFalse()
    }
}
