package me.meeshy.core.kernel.deposit

import com.google.common.truth.Truth.assertThat
import java.util.concurrent.CountDownLatch
import kotlin.concurrent.thread
import kotlinx.coroutines.runBlocking
import me.meeshy.core.kernel.service.KernelStatus
import me.meeshy.sdk.model.security.InMemorySecureStore
import org.junit.Assert.assertThrows
import org.junit.Test

/** #25158, § 3 : l'épingle vit dans le coffre de secrets de l'appareil, une par compte, et part avec le compte. */
class KernelDepositPinsTest {
    private val vault = KernelDepositVault(vaultId = "0123456789abcdef01234567", epoch = 1)
    private val store = InMemorySecureStore()

    private fun KernelDepositPins.pin(account: String, folder: String, key: String = "k-$account-$folder") =
        of(account).update { it.pinning(vault, mapOf(folder to key)) }

    private fun status() = KernelStatus(state = KernelStatus.State.NO_VAULT)

    @Test
    fun `une epingle se relit apres un redemarrage de l'app`() {
        KernelDepositPins(store).pin("moi", "IMAGE")

        assertThat(KernelDepositPins(store).of("moi").read().keys).containsExactly("IMAGE", "k-moi-IMAGE")
    }

    @Test
    fun `deux comptes d'un meme appareil ont deux epingles`() {
        val pins = KernelDepositPins(store)
        pins.pin("moi", "IMAGE")
        pins.pin("elle", "VIDEO")

        val relaunched = KernelDepositPins(store)

        assertThat(relaunched.of("moi").read().keys).containsExactly("IMAGE", "k-moi-IMAGE")
        assertThat(relaunched.of("elle").read().keys).containsExactly("VIDEO", "k-elle-VIDEO")
    }

    @Test
    fun `deux coffres d'un meme compte ecrivent sans se perdre`() {
        val pins = KernelDepositPins(store)
        val start = CountDownLatch(1)
        val writers = (0 until 2).map { side ->
            thread {
                start.await()
                repeat(100) { pins.pin("moi", "F$side-$it") }
            }
        }
        start.countDown()
        writers.forEach { it.join() }

        assertThat(pins.of("moi").read().keys).hasSize(200)
        assertThat(KernelDepositPins(store).of("moi").read().keys).hasSize(200)
    }

    @Test
    fun `un etat relu sous un autre compte, avant ou apres sa lecture, laisse l'epingle intacte`() = runBlocking<Unit> {
        val pins = KernelDepositPins(store).also { it.pin("moi", "IMAGE") }
        var current = "moi"
        val mine = pins.of("moi") { current == "moi" }
        val before = mine.read()

        assertThrows(KernelAccountChanged::class.java) { runBlocking { mine.following { status().also { current = "elle" } } } }
        assertThat(mine.read()).isEqualTo(before)

        assertThrows(KernelAccountChanged::class.java) { runBlocking { mine.following { status().also { current = "moi" } } } }
        assertThat(mine.read()).isEqualTo(before)

        current = "moi"

        mine.following { status() }
        assertThat(mine.read().keys).isEmpty()
    }

    @Test
    fun `se deconnecter efface l'epingle et le reglage de ce compte, et lui seul`() {
        val pins = KernelDepositPins(store)
        pins.pin("moi", "IMAGE")
        pins.of("moi").update { it.copy(setting = KernelDepositMemory(requiresCode = true)) }
        pins.pin("elle", "VIDEO")

        pins.forget("moi")

        assertThat(pins.of("moi").read()).isEqualTo(KernelDepositPin())
        assertThat(KernelDepositPins(store).of("moi").read()).isEqualTo(KernelDepositPin())
        assertThat(KernelDepositPins(store).of("elle").read().keys).hasSize(1)
    }

    @Test
    fun `un coffre qui finit de se fermer apres la deconnexion ne ressuscite pas l'epingle`() {
        val pins = KernelDepositPins(store)
        val late = pins.of("moi")
        pins.forget("moi")

        late.update { it.pinning(vault, mapOf("IMAGE" to "k")) }

        assertThat(pins.of("moi").read()).isEqualTo(KernelDepositPin())
        assertThat(KernelDepositPins(store).of("moi").read()).isEqualTo(KernelDepositPin())
    }

    @Test
    fun `sans compte, rien n'est garde`() {
        val pins = KernelDepositPins(store)
        listOf(null, "", " ").forEach { nobody -> pins.of(nobody).update { it.pinning(vault, mapOf("IMAGE" to "k")) } }

        assertThat(pins.of(null).read()).isEqualTo(KernelDepositPin())
        assertThat(store.keys(null)).isEmpty()
    }

    @Test
    fun `une valeur alteree vaut une epingle absente`() {
        store.put("kernel.deposit.pin.v1", "{\"keys\":", "moi")

        assertThat(KernelDepositPins(store).of("moi").read()).isEqualTo(KernelDepositPin())
    }

    @Test
    fun `une ecriture refusee par l'appareil ne laisse pas l'ancienne epingle servir au prochain lancement`() {
        KernelDepositPins(store).pin("moi", "IMAGE")
        val refusing = object : me.meeshy.sdk.model.security.SecureStore by store {
            override fun put(key: String, value: String, account: String?): Boolean = false
        }

        KernelDepositPins(refusing).pin("moi", "IMAGE", key = "autre")

        assertThat(KernelDepositPins(store).of("moi").read()).isEqualTo(KernelDepositPin())
    }
}
