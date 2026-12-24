package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.CODE
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.FOLDERS
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.OWN
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.POST_KEY
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.PUT_SETTING
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.founded
import org.junit.Test

/** « Demander le code à chaque ajout » (#25158, § 7) : le plus strict gagne, un sceau seul relâche. */
@OptIn(ExperimentalCoroutinesApi::class)
class KernelDepositSettingTest {

    private fun KernelWireGateway.served(): KernelWireGateway.Deposits = checkNotNull(deposits)

    @Test
    fun `activer le reglage le scelle, le memorise, et l'autre appareil le relit`() = runTest {
        val gateway = founded(this)
        val here = KernelDepositDevice(this, gateway)
        val there = KernelDepositDevice(this, gateway)
        there.opened().leave().join()
        val vault = here.opened()
        assertThat(vault.deposits.isAvailable).isTrue()
        assertThat(vault.deposits.requiresCode).isFalse()

        assertThat(vault.deposits.setRequiresCode(true)).isTrue()

        assertThat(gateway.tape).contains(PUT_SETTING)
        assertThat(gateway.served().requiresCode).isTrue()
        assertThat(vault.deposits.requiresCode).isTrue()
        assertThat(here.pins.read().setting.version).isEqualTo(1)
        there.vault().refresh()
        assertThat(there.pins.read().setting.requiresCode).isTrue()
        assertThat(there.pinned).isEqualTo(FOLDERS)
    }

    @Test
    fun `une valeur servie sans sceau ne relache rien, l'ouverture relache par le sceau`() = runTest {
        val gateway = founded(this)
        val device = KernelDepositDevice(this, gateway)
        val vault = device.opened()
        vault.deposits.setRequiresCode(true)
        val strict = gateway.served().settingSeal
        vault.leave().join()

        gateway.served().requiresCode = false
        val fooled = device.opened()
        assertThat(fooled.deposits.requiresCode).isTrue()
        gateway.served().settingSeal = null
        fooled.leave().join()
        assertThat(device.opened().deposits.requiresCode).isTrue()

        gateway.served().settingSeal = strict
        val back = device.opened()
        assertThat(back.deposits.setRequiresCode(false)).isTrue()
        assertThat(back.deposits.requiresCode).isFalse()
        back.leave().join()
        assertThat(device.opened().deposits.requiresCode).isFalse()
    }

    @Test
    fun `desactiver le reglage pose les paires qui manquent, coffre ouvert`() = runTest {
        val gateway = founded(this).apply { served().requiresCode = true }
        val device = KernelDepositDevice(this, gateway)
        val vault = device.opened()
        assertThat(gateway.tape).doesNotContain(POST_KEY)
        assertThat(device.pinned).isEmpty()

        assertThat(vault.deposits.setRequiresCode(false)).isTrue()
        advanceUntilIdle()

        assertThat(device.pinned).isEqualTo(FOLDERS)
        assertThat(vault.ring.depositFolders()).isEqualTo(FOLDERS)
    }

    @Test
    fun `un conflit rend le reglage reel, sans nouvel essai`() = runTest {
        val gateway = founded(this)
        val here = KernelDepositDevice(this, gateway).opened()
        val there = KernelDepositDevice(this, gateway).opened()
        there.deposits.setRequiresCode(true)
        gateway.tape.clear()

        assertThat(here.deposits.setRequiresCode(false)).isFalse()

        assertThat(gateway.tape.count { it == PUT_SETTING }).isEqualTo(1)
        assertThat(here.deposits.requiresCode).isTrue()
        assertThat(here.state.value.lastError).isNull()
        assertThat(here.deposits.setRequiresCode(false)).isTrue()
    }

    @Test
    fun `une ecriture refusee ne change rien ici`() = runTest {
        val gateway = founded(this)
        val vault = KernelDepositDevice(this, gateway).opened()
        gateway.refusals["me/kernel/deposit-setting"] = 503 to "KERNEL_DEPOSIT_UNAVAILABLE"
        assertThat(vault.deposits.setRequiresCode(true)).isFalse()
        assertThat(vault.deposits.requiresCode).isFalse()
        assertThat(vault.state.value.lastError).isNotNull()
    }

    @Test
    fun `son propre echo ne referme pas le Kernel, celui d'un autre appareil si`() = runTest {
        val gateway = founded(this)
        val vault = KernelDepositDevice(this, gateway).opened()
        vault.deposits.setRequiresCode(true)
        val origin = checkNotNull(gateway.lastOrigin)
        assertThat(vault.stateChanged(KernelStateEvent("deposit-setting-changed", origin))).isNull()
        assertThat(vault.isOpen).isTrue()
        vault.stateChanged(KernelStateEvent("deposit-setting-changed", "ailleurs"))
        assertThat(vault.isOpen).isFalse()
    }

    @Test
    fun `mode code, une ouverture prouve et epingle ce qui est servi, sans rien envoyer`() = runTest {
        val gateway = founded(this)
        KernelDepositDevice(this, gateway).opened().also { it.deposits.setRequiresCode(true) }.leave().join()
        gateway.tape.clear()
        val device = KernelDepositDevice(this, gateway)

        val vault = device.opened(isPanel = false)
        vault.unlock(OWN, KernelCategory.AUDIO)

        assertThat(device.pinned).isEqualTo(FOLDERS)
        assertThat(gateway.tape.filter { "deposit" in it }).isEmpty()
    }

    @Test
    fun `un coffre recree a une cle neuve repart sans code exige`() = runTest {
        val gateway = founded(this)
        val device = KernelDepositDevice(this, gateway)
        device.opened().also { it.deposits.setRequiresCode(true) }.leave().join()

        gateway.wrappedMasterKey = null
        gateway.deposits = KernelWireGateway.Deposits()
        val vault = device.vault().also { it.refresh() }
        assertThat(vault.deposits.requiresCode).isTrue()
        assertThat(vault.create(CODE)).isEqualTo(KernelCreateOutcome.CREATED)
        advanceUntilIdle()

        assertThat(vault.deposits.requiresCode).isFalse()
        assertThat(device.pinned).isEqualTo(FOLDERS)
    }
}
