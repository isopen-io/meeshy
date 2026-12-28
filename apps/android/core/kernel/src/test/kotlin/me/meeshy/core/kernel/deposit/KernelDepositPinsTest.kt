package me.meeshy.core.kernel.deposit

import com.google.common.truth.Truth.assertThat
import java.util.concurrent.CountDownLatch
import kotlin.concurrent.thread
import kotlinx.coroutines.runBlocking
import me.meeshy.core.kernel.service.KernelStatus
import me.meeshy.sdk.model.security.InMemorySecureStore
import me.meeshy.sdk.model.security.SecureStore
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

    // L'appareil refuse d'écrire

    /** Il rend encore ce qu'il tient ; il n'écrit plus tant que [refuses] tient. */
    private class Refusing(private val inner: SecureStore) : SecureStore by inner {
        var refuses = true
        var asked = 0
        override fun put(key: String, value: String, account: String?): Boolean {
            asked++
            return !refuses && inner.put(key, value, account)
        }
    }

    private val sealed = KernelDepositMemory(seal = "s", requiresCode = false, version = 2)

    /** Une épingle écrite, avec une clé, un réglage qui dispense du code et un retrait dû ; puis l'appareil qui refuse. */
    private fun written(): Refusing {
        KernelDepositPins(store).of("moi").update { it.pinning(vault, mapOf("IMAGE" to "k")).copy(setting = sealed).owing(first) }
        return Refusing(store)
    }

    private val first = KernelOwedWithdrawal("client-1", "message-1")
    private val second = KernelOwedWithdrawal("client-2", "message-2")

    @Test
    fun `une epingle que l'appareil refuse perd ses cles, exige le code et garde chaque retrait du`() {
        val pins = KernelDepositPins(written())

        pins.of("moi").update { it.owing(second) }

        val held = pins.of("moi").read()
        assertThat(held.keys).isEmpty()
        assertThat(held.vaultId).isNull()
        assertThat(held.setting).isEqualTo(sealed.copy(requiresCode = true))
        assertThat(held.withdrawals).containsExactly(first, second)
        assertThat(pins.of("elle").read()).isEqualTo(KernelDepositPin())
    }

    @Test
    fun `l'epingle refusee s'ecrit des que l'appareil accepte, et le prochain lancement ne lit plus l'ancienne`() {
        val device = written()
        val pins = KernelDepositPins(device)
        pins.of("moi").update { it.owing(second) }

        device.refuses = false
        val held = pins.of("moi").read()

        assertThat(held.keys).isEmpty()
        assertThat(KernelDepositPins(store).of("moi").read()).isEqualTo(held)
        val writes = device.asked
        pins.of("moi").read()
        assertThat(device.asked).isEqualTo(writes)
    }

    @Test
    fun `une ecriture refusee par l'appareil ne laisse pas l'ancienne epingle servir au prochain lancement`() {
        KernelDepositPins(store).pin("moi", "IMAGE")

        KernelDepositPins(Refusing(store)).pin("moi", "IMAGE", key = "autre")

        assertThat(KernelDepositPins(store).of("moi").read()).isEqualTo(KernelDepositPin())
    }

    @Test
    fun `le code exige a chaque ajout tient au prochain lancement, meme si l'appareil a refuse de l'ecrire`() {
        KernelDepositPins(store).of("moi").update { it.pinning(vault, mapOf("IMAGE" to "k")).copy(setting = sealed) }
        val device = Refusing(store)
        val pins = KernelDepositPins(device)

        pins.of("moi").update { it.requiringCode() }

        assertThat(KernelDepositPins(store).of("moi").read().keys).isEmpty()
        device.refuses = false
        val held = pins.of("moi").read()
        assertThat(held.setting).isEqualTo(sealed.copy(requiresCode = true))
        assertThat(KernelDepositPins(store).of("moi").read()).isEqualTo(held)
    }

    /** L'enregistrement est le seul à nommer ce message : l'effacer le laisserait dans le Kernel. L'ancienne épingle reste avec lui. */
    @Test
    fun `tant qu'un retrait est du, une ecriture refusee n'efface pas l'enregistrement`() {
        KernelDepositPins(written()).of("moi").update { it.requiringCode() }

        assertThat(KernelDepositPins(store).of("moi").read().withdrawals).containsExactly(first)
    }

    @Test
    fun `une epingle ecrite apres un refus est celle qui compte`() {
        val device = written()
        val pins = KernelDepositPins(device)
        pins.of("moi").update { it.owing(second) }

        device.refuses = false
        pins.of("moi").update { it.pinning(vault, mapOf("IMAGE" to "k2")).copy(setting = sealed) }

        val held = pins.of("moi").read()
        assertThat(held.keys).containsExactly("IMAGE", "k2")
        assertThat(held.setting.requiresCode).isFalse()
        assertThat(KernelDepositPins(store).of("moi").read()).isEqualTo(held)
    }

    @Test
    fun `une cle epinglee pendant le refus ne sert pas`() {
        val pins = KernelDepositPins(written())
        pins.of("moi").update { it.owing(second) }

        pins.of("moi").update { it.pinning(vault, mapOf("VIDEO" to "k")).copy(setting = sealed) }

        assertThat(pins.of("moi").read().keys).isEmpty()
        assertThat(pins.of("moi").read().setting.requiresCode).isTrue()
    }

    @Test
    fun `un retrait que l'appareil tient encore ne s'oublie pas`() {
        val pins = KernelDepositPins(written())

        pins.of("moi").update { it.settled(first.clientItemId) }

        assertThat(pins.of("moi").read().withdrawals).containsExactly(first)
    }

    @Test
    fun `se deconnecter efface aussi l'epingle refusee, et rien ne s'en ecrit plus`() {
        val device = written()
        val pins = KernelDepositPins(device)
        val late = pins.of("moi")
        late.update { it.owing(second) }

        pins.forget("moi")
        device.refuses = false
        late.read()

        assertThat(late.read()).isEqualTo(KernelDepositPin())
        assertThat(pins.of("moi").read()).isEqualTo(KernelDepositPin())
        assertThat(KernelDepositPins(store).of("moi").read()).isEqualTo(KernelDepositPin())
    }
}
