package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.screen.KernelVaultDoorLayout
import me.meeshy.core.kernel.service.KernelCategory
import org.junit.Test

/** #26436 — la porte du coffre suit les étapes réelles d'une ouverture, et ne bouge qu'une fois le code accepté. */
class KernelVaultDoorTest {

    private fun TestScope.vault(gateway: FakeGateway) = KernelVault(gateway, FakeOpaque(), scope = this as CoroutineScope,
        clock = { 1_800_000_000_000L }, crypto = UnconfinedTestDispatcher(testScheduler))

    private fun photo(category: KernelCategory) = KernelIncoming(KernelPlainSource.of(byteArrayOf(1)), "a", "image/jpeg", category, thumbnail = null)

    private fun KernelVault.door(category: KernelCategory? = null) = state.value.door.above(category)

    @Test
    fun `fermee pendant la verification, puis ouverte au rythme de la lecture`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("246813")
        vault.library.add(photo(KernelCategory.IMAGE))
        vault.library.add(photo(KernelCategory.VIDEO))
        vault.leave().join()
        val seen = mutableListOf<KernelVaultDoor>()
        gateway.onUnlockFinish = { seen += vault.door() }
        gateway.onItems = { seen += vault.door() }

        assertThat(vault.unlock("246813", warmsRecents = true)).isEqualTo(KernelUnlockOutcome.Opened)

        assertThat(seen.first()).isEqualTo(KernelVaultDoor.Checking)
        assertThat(seen[1]).isEqualTo(KernelVaultDoor.Ajar)
        assertThat(seen.map { it.openness }).isInOrder()
        assertThat(vault.door().openness).isEqualTo(1f)
        assertThat(vault.door(KernelCategory.IMAGE)).isEqualTo(KernelVaultDoor.Closed)
    }

    @Test
    fun `un code refuse, une coupure ou une sortie la laissent fermee`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("246813")
        vault.leave().join()

        vault.unlock("999999")
        assertThat(vault.door()).isEqualTo(KernelVaultDoor.Closed)

        gateway.onUnlockFinish = { throw java.io.IOException("hors ligne") }
        vault.unlock("246813")
        assertThat(vault.door()).isEqualTo(KernelVaultDoor.Closed)

        gateway.onUnlockFinish = { vault.leave() }
        vault.unlock("246813")
        assertThat(vault.door()).isEqualTo(KernelVaultDoor.Closed)
    }

    @Test
    fun `sortir du Kernel referme la porte`() = runTest {
        val vault = vault(FakeGateway())
        vault.create("246813")
        vault.leave().join()
        vault.unlock("246813")

        vault.leave().join()

        assertThat(vault.door()).isEqualTo(KernelVaultDoor.Closed)
    }

    @Test
    fun `le coffre prend la place que le pave lui laisse, et s'efface avant lui`() {
        assertThat(KernelVaultDoorLayout.side(availableHeight = 2_000f, fontScale = 1f)).isEqualTo(KernelVaultDoorLayout.LARGEST)
        assertThat(KernelVaultDoorLayout.side(availableHeight = 600f, fontScale = 1f)).isNull()
        assertThat(KernelVaultDoorLayout.side(availableHeight = 2_000f, fontScale = 1.5f)).isNull()
        val between = requireNotNull(KernelVaultDoorLayout.side(availableHeight = 680f, fontScale = 1f))
        assertThat(between).isAtLeast(KernelVaultDoorLayout.SMALLEST)
        assertThat(between).isLessThan(KernelVaultDoorLayout.LARGEST)
    }
}
