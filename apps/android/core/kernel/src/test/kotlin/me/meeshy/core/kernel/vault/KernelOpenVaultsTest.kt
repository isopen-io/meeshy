package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelServiceProviding
import org.junit.Test

/** #24619 — une fin de session sort de CHAQUE coffre vivant et n'a fini qu'une fois ses révocations rendues. */
@OptIn(ExperimentalCoroutinesApi::class)
class KernelOpenVaultsTest {

    private val openVaults = KernelOpenVaults()

    private class SlowLock(val inner: FakeGateway, val answer: suspend () -> Unit) : KernelServiceProviding by inner {
        override suspend fun lock(session: String) {
            answer()
            inner.lock(session)
        }
    }

    private fun TestScope.vault(gateway: KernelServiceProviding) =
        KernelVault(gateway, FakeOpaque(), scope = this, crypto = UnconfinedTestDispatcher(testScheduler), openVaults = openVaults)

    @Test
    fun `chaque coffre ouvert se referme et révoque sa session`() = runTest {
        val screen = FakeGateway()
        val sheet = FakeGateway()
        val vaults = listOf(vault(screen), vault(sheet)).onEach { it.create("1234") }

        openVaults.leaveAll()

        assertThat(screen.revoked).containsExactly("s1")
        assertThat(sheet.revoked).containsExactly("s1")
        vaults.forEach { vault -> KernelCategory.entries.forEach { assertThat(vault.isReadable(it)).isFalse() } }
    }

    @Test
    fun `une révocation partie d'un écran déjà fermé est attendue`() = runTest {
        val network = CompletableDeferred<Unit>()
        val gateway = FakeGateway()
        val vault = vault(SlowLock(gateway) { network.await() })
        vault.create("1234")
        vault.leave()

        val ending = launch { openVaults.leaveAll() }
        runCurrent()
        assertThat(ending.isCompleted).isFalse()

        network.complete(Unit)
        ending.join()
        assertThat(gateway.revoked).containsExactly("s1")
    }

    @Test
    fun `une ouverture en vol est attendue, et la session qu'elle rend se révoque`() = runTest {
        val network = CompletableDeferred<Unit>()
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("1234")
        vault.leave().join()
        gateway.onUnlockFinish = { network.await() }
        launch { vault.unlock("1234") }
        runCurrent()

        val ending = launch { openVaults.leaveAll() }
        runCurrent()
        assertThat(ending.isCompleted).isFalse()

        network.complete(Unit)
        ending.join()
        assertThat(gateway.revoked).containsExactly("s1", "s2").inOrder()
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
    }

    @Test
    fun `rien ne se rouvre entre la fin de session et l'effacement des jetons`() = runTest {
        val gateway = FakeGateway()
        val before = vault(gateway)
        before.create("1234")

        openVaults.leaveAll()

        assertThat(before.unlock("1234")).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.LOCKED))
        assertThat(vault(gateway).unlock("1234")).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.LOCKED))
        val unborn = FakeGateway()
        assertThat(vault(unborn).create("1234")).isEqualTo(KernelCreateOutcome.FAILED)
        assertThat(unborn.hasVault).isFalse()

        openVaults.reopen()
        assertThat(vault(gateway).unlock("1234")).isEqualTo(KernelUnlockOutcome.Opened)
    }

    @Test
    fun `hors ligne, les clés s'effacent et l'attente aboutit`() = runTest {
        val vault = vault(SlowLock(FakeGateway()) { throw IOException("hors ligne") })
        vault.create("1234")

        openVaults.leaveAll()

        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
    }
}
