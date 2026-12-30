package me.meeshy.sdk.lock

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import me.meeshy.sdk.model.lock.PinAttemptOutcome
import me.meeshy.sdk.model.security.InMemorySecureStore
import me.meeshy.sdk.model.security.SecureStore
import org.junit.Test
import java.security.MessageDigest

/** #15076 : les codes à quatre et six chiffres résistent aux essais répétés, sur l'appareil comme sur une copie du coffre. */
class ConversationPinAttemptsTest {

    private val minute = 60_000L
    private var clock = 1_800_000_000_000L
    private val vault = InMemorySecureStore()

    private fun store(vault: SecureStore = this.vault) =
        EncryptedConversationLockStore(vault, MutableStateFlow(true), iterations = 1_000, now = { clock })

    /** Le SHA-256 nu qu'écrivaient les versions antérieures, recalculé sans le code testé. */
    private fun legacy(pin: String): String =
        MessageDigest.getInstance("SHA-256").digest(pin.toByteArray()).joinToString("") { "%02x".format(it) }

    private fun ConversationLockStore.failOn(id: String, times: Int) = List(times) { attemptLock(id, "0000") }

    @Test
    fun `codes are kept salted and slow, never as a bare hash`() {
        store().apply {
            setMasterPin("123456")
            setLock("c1", "1234")
            setLock("c2", "1234")
        }

        val kept = listOf("master_pin", "lock_c1", "lock_c2").map { checkNotNull(vault.get(it)) }

        kept.forEach { assertThat(it).startsWith("pbkdf2-sha256$1000$") }
        assertThat(kept.toSet()).hasSize(3)
    }

    @Test
    fun `a code set by an older version still opens, and is kept better from then on`() {
        vault.put("master_pin", legacy("123456"))
        vault.put("lock_c1", legacy("1234"))
        val sut = store()

        assertThat(sut.attemptLock("c1", "9999")).isEqualTo(PinAttemptOutcome.Rejected())
        assertThat(vault.get("lock_c1")).isEqualTo(legacy("1234"))

        assertThat(sut.attemptLock("c1", "1234")).isEqualTo(PinAttemptOutcome.Granted)
        assertThat(sut.attemptMasterPin("123456")).isEqualTo(PinAttemptOutcome.Granted)

        assertThat(vault.get("lock_c1")).startsWith("pbkdf2-sha256$")
        assertThat(vault.get("master_pin")).startsWith("pbkdf2-sha256$")
        assertThat(store().attemptLock("c1", "1234")).isEqualTo(PinAttemptOutcome.Granted)
        assertThat(store().attemptMasterPin("123456")).isEqualTo(PinAttemptOutcome.Granted)
    }

    @Test
    fun `an old code that cannot be rewritten keeps opening its chat`() {
        val refusing = object : SecureStore by vault {
            override fun put(key: String, value: String, account: String?): Boolean = false
        }
        vault.put("lock_c1", legacy("1234"))

        repeat(2) { assertThat(store(refusing).attemptLock("c1", "1234")).isEqualTo(PinAttemptOutcome.Granted) }
        assertThat(vault.get("lock_c1")).isEqualTo(legacy("1234"))
    }

    @Test
    fun `four failures are free, then each one doubles the wait`() {
        val sut = store().apply { setLock("c1", "1234") }

        assertThat(sut.failOn("c1", 4)).containsExactlyElementsIn(List(4) { PinAttemptOutcome.Rejected() })
        assertThat(sut.attemptLock("c1", "0000")).isEqualTo(PinAttemptOutcome.Rejected(30_000))
        clock += 30_000
        assertThat(sut.attemptLock("c1", "0000")).isEqualTo(PinAttemptOutcome.Rejected(minute))
    }

    @Test
    fun `while the wait runs no code is examined, not even the right one, and nothing more is counted`() {
        val sut = store().apply { setLock("c1", "1234") }
        sut.failOn("c1", 5)
        clock += 10_000

        assertThat(sut.attemptLock("c1", "1234")).isEqualTo(PinAttemptOutcome.Throttled(20_000))
        assertThat(sut.attemptLock("c1", "0000")).isEqualTo(PinAttemptOutcome.Throttled(20_000))
        clock += 20_000

        assertThat(sut.attemptLock("c1", "1234")).isEqualTo(PinAttemptOutcome.Granted)
        assertThat(sut.failOn("c1", 4)).containsExactlyElementsIn(List(4) { PinAttemptOutcome.Rejected() })
    }

    @Test
    fun `closing the app does not reset the wait`() {
        store().apply { setLock("c1", "1234") }.failOn("c1", 5)

        assertThat(store().attemptLock("c1", "1234")).isEqualTo(PinAttemptOutcome.Throttled(30_000))
    }

    @Test
    fun `moving the clock back starts the whole wait again`() {
        store().apply { setLock("c1", "1234") }.failOn("c1", 5)
        clock -= 60 * minute

        assertThat(store().attemptLock("c1", "1234")).isEqualTo(PinAttemptOutcome.Throttled(30_000))
        clock += 30_000

        assertThat(store().attemptLock("c1", "1234")).isEqualTo(PinAttemptOutcome.Granted)
    }

    @Test
    fun `each code waits on its own`() {
        val sut = store().apply {
            setMasterPin("123456")
            setLock("c1", "1234")
            setLock("c2", "1234")
        }
        sut.failOn("c1", 5)

        assertThat(sut.attemptLock("c2", "1234")).isEqualTo(PinAttemptOutcome.Granted)
        assertThat(sut.attemptMasterPin("123456")).isEqualTo(PinAttemptOutcome.Granted)
        repeat(5) { sut.attemptMasterPin("000000") }
        assertThat(sut.attemptMasterPin("123456")).isEqualTo(PinAttemptOutcome.Throttled(30_000))
    }

    @Test
    fun `the count of failures is never taken for a protected chat`() {
        val sut = store().apply {
            setMasterPin("123456")
            setLock("c1", "1234")
            moveToKernel("c1")
        }
        sut.failOn("c1", 2)
        sut.attemptMasterPin("000000")

        val reopened = store()
        assertThat(reopened.lockedConversationIds).containsExactly("c1")
        assertThat(reopened.shelter.kernelIds).containsExactly("c1")
        assertThat(vault.keys()).hasSize(5)
    }

    @Test
    fun `a removed code leaves no count behind, and a new code starts from zero`() {
        val sut = store().apply {
            setMasterPin("123456")
            listOf("c1", "c2", "c3").forEach { setLock(it, "1234") }
        }
        listOf("c1", "c2", "c3").forEach { sut.failOn(it, 5) }
        repeat(5) { sut.attemptMasterPin("000000") }

        sut.setLock("c1", "4321")
        sut.removeLock("c2")
        sut.setMasterPin("654321")

        assertThat(sut.attemptLock("c1", "4321")).isEqualTo(PinAttemptOutcome.Granted)
        assertThat(sut.attemptMasterPin("654321")).isEqualTo(PinAttemptOutcome.Granted)
        sut.failOn("c1", 1)
        sut.removeAllLocks()
        sut.forceRemoveMasterPin()
        assertThat(vault.keys()).isEmpty()
    }

    @Test
    fun `a code the vault refuses to keep is said not to be kept`() {
        val sut = store(InMemorySecureStore(failWrites = true))

        assertThat(sut.setMasterPin("123456")).isFalse()
        assertThat(sut.setLock("c1", "1234")).isFalse()
        assertThat(sut.isLocked("c1")).isFalse()
    }

    @Test
    fun `checking a code leaves the thread that asked`() = runBlocking {
        val threads = mutableSetOf<Thread>()
        val watching = object : SecureStore by vault {
            override fun get(key: String, account: String?): String? {
                threads += Thread.currentThread()
                return vault.get(key, account)
            }
        }
        val sut = EncryptedConversationLockStore(watching, iterations = 1_000, derivation = Dispatchers.Default).apply { setLock("c1", "1234") }
        threads.clear()

        assertThat(sut.oracle().attemptLock("c1", "1234")).isEqualTo(PinAttemptOutcome.Granted)

        assertThat(threads).isNotEmpty()
        assertThat(threads).doesNotContain(Thread.currentThread())
    }
}
