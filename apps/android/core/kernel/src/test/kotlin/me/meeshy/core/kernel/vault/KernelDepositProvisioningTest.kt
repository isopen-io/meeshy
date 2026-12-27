package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.deposit.KernelDepositCandidate
import me.meeshy.core.kernel.deposit.KernelDepositKey
import me.meeshy.core.kernel.deposit.KernelDepositPins
import me.meeshy.core.kernel.deposit.KernelDepositVault
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelDepositPair
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.CODE
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.FOLDERS
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.OWN
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.POST_KEY
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.founded
import me.meeshy.sdk.model.security.InMemorySecureStore
import org.junit.Test

/** À chaque ouverture, chaque dossier ouvert a sa clé de dépôt, prouvée puis épinglée (#25158, § 3 et 4). */
@OptIn(ExperimentalCoroutinesApi::class)
class KernelDepositProvisioningTest {
    private val named = KernelDepositVault(KernelWireGateway.VAULT_ID, KernelWireGateway.EPOCH)

    private fun KernelWireGateway.served(): KernelWireGateway.Deposits = checkNotNull(deposits)

    @Test
    fun `un coffre existant pose et epingle une paire par dossier, une fois`() = runTest {
        val gateway = founded(this)
        val device = KernelDepositDevice(this, gateway)

        device.opened().leave().join()
        assertThat(gateway.tape.count { it == POST_KEY }).isEqualTo(4)
        assertThat(device.pins.read().keys).isEqualTo(gateway.served().pairs.mapValues { it.value.publicKey })
        assertThat(device.pinned).isEqualTo(FOLDERS)

        gateway.tape.clear()
        device.opened().leave().join()
        assertThat(gateway.tape).doesNotContain(POST_KEY)
        assertThat(device.pinned).isEqualTo(FOLDERS)
    }

    @Test
    fun `un coffre neuf pose ses paires des sa creation`() = runTest {
        val gateway = KernelWireGateway().apply { deposits = KernelWireGateway.Deposits() }
        val device = KernelDepositDevice(this, gateway)
        val vault = device.vault()

        assertThat(vault.create(CODE)).isEqualTo(KernelCreateOutcome.CREATED)
        advanceUntilIdle()

        assertThat(device.pinned).isEqualTo(FOLDERS)
        vault.leave().join()
        assertThat(device.pinned).isEqualTo(FOLDERS)
    }

    /** Ce que l'appareil refuse d'écrire ne vaut pas : le code se demande, aucune paire ne part, et le Kernel s'ouvre quand même. */
    @Test
    fun `une epingle que l'appareil refuse d'ecrire demande le code et ne pose aucune cle`() = runTest {
        val gateway = founded(this)
        val device = KernelDepositDevice(this, gateway, KernelDepositPins(InMemorySecureStore(failWrites = true)).of("moi"))

        val vault = device.opened()

        assertThat(vault.isOpen).isTrue()
        assertThat(vault.deposits.requiresCode).isTrue()
        assertThat(device.pinned).isEmpty()
        assertThat(gateway.tape).doesNotContain(POST_KEY)
    }

    @Test
    fun `une passerelle ancienne ne recoit rien de plus`() = runTest {
        val gateway = founded(this, serving = false)
        val device = KernelDepositDevice(this, gateway)
        device.opened().leave().join()
        assertThat(gateway.tape).doesNotContain(POST_KEY)
        assertThat(device.pinned).isEmpty()
    }

    @Test
    fun `une fonction coupee ne recoit aucune paire`() = runTest {
        val gateway = founded(this).apply { served().available = false }
        KernelDepositDevice(this, gateway).opened().leave().join()
        assertThat(gateway.tape).doesNotContain(POST_KEY)
    }

    @Test
    fun `un dossier a code propre s'approvisionne a l'ouverture de son code`() = runTest {
        val gateway = founded(this, ownCode = KernelCategory.IMAGE)
        val device = KernelDepositDevice(this, gateway)
        val vault = device.opened()
        assertThat(device.pinned).isEqualTo(FOLDERS - "IMAGE")

        assertThat(vault.unlock(OWN, KernelCategory.IMAGE)).isEqualTo(KernelUnlockOutcome.Opened)
        advanceUntilIdle()
        assertThat(device.pinned).isEqualTo(FOLDERS)
    }

    @Test
    fun `deux appareils en meme temps epinglent la meme paire, celle de la base`() = runTest {
        val gateway = founded(this)
        val first = KernelDepositDevice(this, gateway)
        val second = KernelDepositDevice(this, gateway)
        val a = first.vault().also { it.refresh() }
        val b = second.vault().also { it.refresh() }
        a.unlock(CODE)
        b.unlock(CODE)
        advanceUntilIdle()

        assertThat(gateway.tape.count { it == POST_KEY }).isEqualTo(8)
        assertThat(first.pinned).isEqualTo(FOLDERS)
        assertThat(second.pins.read().keys).isEqualTo(first.pins.read().keys)
    }

    @Test
    fun `un echec de la pose n'empeche ni l'ouverture ni l'ajout`() = runTest {
        val gateway = founded(this)
        gateway.refusals["me/kernel/deposit-keys"] = 503 to "KERNEL_DEPOSIT_UNAVAILABLE"
        val device = KernelDepositDevice(this, gateway)
        val vault = device.opened()

        assertThat(vault.isOpen).isTrue()
        assertThat(vault.state.value.lastError).isNull()
        assertThat(vault.library.add(KernelDepositDevice.incoming())).isTrue()
        assertThat(device.pinned.size).isEqualTo(3)
    }

    @Test
    fun `on n'epingle pas apres un verrouillage`() = runTest {
        val gateway = founded(this)
        val device = KernelDepositDevice(this, gateway)
        val vault = device.vault().also { it.refresh() }
        gateway.served().beforeKeyIsStored = { vault.leave() }
        vault.unlock(CODE)
        advanceUntilIdle()
        assertThat(device.pinned).isEmpty()
    }

    @Test
    fun `reduire les cles n'empeche pas d'epingler, et la garde peut attendre la pose`() = runTest {
        val gateway = founded(this)
        val device = KernelDepositDevice(this, gateway)
        val vault = device.vault(isPanel = false).also { it.refresh() }
        vault.unlock(CODE)
        vault.narrowKeys(setOf(KernelCategory.IMAGE))
        assertThat(device.pinned).isEmpty()

        vault.deposits.settled()

        assertThat(device.pinned).isEqualTo(FOLDERS)
        assertThat(vault.ring.depositFolders()).containsExactly("IMAGE")
    }

    @Test
    fun `une paire que la cle du dossier n'authentifie pas ne s'epingle jamais, et rien ne la remplace`() = runTest {
        val gateway = founded(this)
        val device = KernelDepositDevice(this, gateway)
        device.opened().leave().join()
        val forged = KernelDepositCandidate.drawn("IMAGE", named, KernelCrypto.randomKey())!!.pair
        gateway.served().pairs["IMAGE"] = forged
        gateway.tape.clear()

        val vault = device.opened()

        assertThat(device.pinned).isEqualTo(FOLDERS - "IMAGE")
        assertThat(vault.ring.depositFolders()).isEqualTo(FOLDERS - "IMAGE")
        assertThat(gateway.tape).doesNotContain(POST_KEY)
        assertThat(vault.isOpen).isTrue()
    }

    @Test
    fun `la preuve refuse chaque champ change`() {
        val folderKey = KernelCrypto.randomKey()
        val pair = KernelDepositCandidate.drawn("IMAGE", named, folderKey)!!.pair
        val other = KernelDepositCandidate.drawn("IMAGE", named, folderKey)!!.pair
        fun proves(pair: KernelDepositPair, vault: KernelDepositVault = named, key: ByteArray = folderKey) = KernelDepositKey.proven(pair, vault, key) != null

        assertThat(proves(pair)).isTrue()
        assertThat(proves(pair, key = KernelCrypto.randomKey())).isFalse()
        assertThat(proves(pair, vault = named.copy(epoch = 2))).isFalse()
        assertThat(proves(pair, vault = named.copy(vaultId = "f".repeat(24)))).isFalse()
        assertThat(proves(pair.copy(folder = "VIDEO"))).isFalse()
        assertThat(proves(pair.copy(publicKey = other.publicKey))).isFalse()
        assertThat(proves(pair.copy(publicKey = other.publicKey, keyId = other.keyId))).isFalse()
        assertThat(proves(pair.copy(keyId = other.keyId))).isFalse()
        assertThat(proves(pair.copy(sealedPrivateKey = other.sealedPrivateKey))).isFalse()
    }

    @Test
    fun `un etat relu d'un autre coffre efface les cles, un changement de code les garde`() = runTest {
        val gateway = founded(this)
        val device = KernelDepositDevice(this, gateway)
        val vault = device.opened()
        assertThat(vault.changeVaultCode("135791")).isTrue()
        vault.leave().join()
        device.vault().refresh()
        assertThat(device.pinned).isEqualTo(FOLDERS)

        device.pins.update { it.copy(epoch = 2) }
        device.vault().refresh()
        assertThat(device.pins.read().vaultId).isNull()
        assertThat(device.pinned).isEmpty()
    }

    @Test
    fun `un kernel detruit efface les cles et garde la memoire du reglage`() = runTest {
        val gateway = founded(this)
        val device = KernelDepositDevice(this, gateway)
        device.opened().leave().join()
        device.pins.update { it.copy(setting = it.setting.copy(requiresCode = true)) }
        gateway.wrappedMasterKey = null
        device.vault().refresh()
        assertThat(device.pinned).isEmpty()
        assertThat(device.pins.read().setting.requiresCode).isTrue()
    }

    @Test
    fun `un accord sans epoque coherente ou au coffre mal nomme n'epingle rien`() = runTest {
        for (change in listOf<KernelWireGateway.Deposits.() -> Unit>({ epoch = 2 }, { vaultId = "un coffre" })) {
            val gateway = founded(this).apply { served().change() }
            val device = KernelDepositDevice(this, gateway)
            assertThat(device.opened().isOpen).isTrue()
            assertThat(device.pinned).isEmpty()
            assertThat(gateway.tape).doesNotContain(POST_KEY)
        }
    }

    @Test
    fun `un accord incoherent retire les cles deja epinglees et garde le reglage, une passerelle ancienne n'y touche pas`() = runTest {
        val gateway = founded(this)
        val device = KernelDepositDevice(this, gateway)
        device.opened().leave().join()
        val served = gateway.served()
        gateway.deposits = null
        device.opened().leave().join()
        assertThat(device.pinned).isEqualTo(FOLDERS)

        gateway.deposits = served.apply { epoch = 2 }
        val remembered = device.pins.read().setting
        device.opened().leave().join()
        assertThat(device.pinned).isEmpty()
        assertThat(device.pins.read().setting).isEqualTo(remembered)
    }

    @Test
    fun `un etat lu pour l'ancien coffre ne retire pas l'epingle posee pendant sa lecture`() = runTest {
        val gateway = founded(this)
        val device = KernelDepositDevice(this, gateway)
        device.opened().leave().join()
        val fresh = device.pins.read().copy(vaultId = "a".repeat(24))
        gateway.beforeAnswer = { if (it.path == "me/kernel") device.pins.update { fresh } }

        device.vault().refresh()

        assertThat(device.pins.read()).isEqualTo(fresh)
    }

    @Test
    fun `la cle de depot s'efface partout ou celle du dossier s'efface`() = runTest {
        val gateway = founded(this, ownCode = KernelCategory.AUDIO)
        val vault = KernelDepositDevice(this, gateway).opened()
        vault.unlock(OWN, KernelCategory.AUDIO)
        advanceUntilIdle()
        fun keys() = vault.ring.depositFolders().also { assertThat(vault.ring.openFolders()).containsAtLeastElementsIn(it) }
        assertThat(keys()).isEqualTo(FOLDERS)

        vault.closeCategories(setOf(KernelCategory.AUDIO))
        assertThat(keys()).isEqualTo(FOLDERS - "AUDIO")
        vault.narrowKeys(setOf(KernelCategory.VIDEO))
        assertThat(keys()).containsExactly("VIDEO")
        vault.leave()
        assertThat(keys()).isEmpty()
    }
}
