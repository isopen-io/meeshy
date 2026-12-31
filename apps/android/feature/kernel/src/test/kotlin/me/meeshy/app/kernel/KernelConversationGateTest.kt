package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.sdk.lock.KernelReadiness
import me.meeshy.sdk.net.InMemoryServedKernelMemory
import org.junit.Test

/** #26785 — « Chats du Kernel » et l'action « Kernel » n'existent que là où le Kernel existe. */
@OptIn(ExperimentalCoroutinesApi::class)
class KernelConversationGateTest {

    private val gateway = HostGateway()
    private val account = FakeKeepAccount()
    private val memory = InMemoryServedKernelMemory(initial = true)

    private fun gate(clients: KernelClientProviding = HostClients()) =
        KernelConversationGate(gateway, clients, account, memory, CoroutineScope(UnconfinedTestDispatcher()))

    @Test
    fun `un compte inscrit, un serveur qui sert le Kernel et le client qui l'ouvre`() {
        assertThat(gate().isOffered.value).isTrue()
        assertThat(gate(NoClient).isOffered.value).isFalse()

        account.state.value = null
        assertThat(gate().isOffered.value).isFalse()
    }

    @Test
    fun `la reponse du serveur se retient en silence, une panne ne change rien`() = runTest {
        val gate = gate()

        gateway.statusFailure = IOException("hors ligne")
        gate.revalidate()
        assertThat(gate.isOffered.value).isTrue()

        gateway.statusFailure = KernelServiceError.Unavailable
        gate.revalidate()
        assertThat(gate.isOffered.value).isFalse()

        gateway.statusFailure = null
        gate.revalidate()
        assertThat(gate.isOffered.value).isTrue()
    }

    @Test
    fun `un invite ne demande rien au serveur`() = runTest {
        account.state.value = null
        memory.learn(served = false)

        val gate = gate()
        gate.revalidate()

        assertThat(memory.isServed()).isFalse()
        assertThat(gate.readiness()).isEqualTo(KernelReadiness.UNKNOWN)
    }

    @Test
    fun `un chat ne se range que dans un Kernel qui existe`() = runTest {
        val gate = gate()
        assertThat(gate.readiness()).isEqualTo(KernelReadiness.NEEDS_KERNEL)

        gateway.hasVault = true
        assertThat(gate.readiness()).isEqualTo(KernelReadiness.READY)

        gateway.statusFailure = IOException("hors ligne")
        assertThat(gate.readiness()).isEqualTo(KernelReadiness.UNKNOWN)
    }
}
