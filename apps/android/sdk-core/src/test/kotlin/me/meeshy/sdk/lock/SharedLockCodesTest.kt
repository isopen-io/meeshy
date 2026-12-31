package me.meeshy.sdk.lock

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.lock.ConversationShelter
import me.meeshy.sdk.model.lock.PinAttemptOutcome
import me.meeshy.sdk.model.security.InMemorySecureStore
import me.meeshy.sdk.model.security.SecureRead
import me.meeshy.sdk.model.security.SecureStore
import me.meeshy.sdk.model.security.VaultCondition
import org.junit.Test

/** #20764 : les codes communs d'avant sont remis en copie à chaque compte, puis s'effacent, sans jamais rouvrir un chat. */
class SharedLockCodesTest {

    private val served = MutableStateFlow(true)
    private val account = InMemoryOpenAccount("ada")
    private var known: Set<String>? = setOf("ada", "bob")
    private var clock = 1_800_000_000_000L
    private var heirs = InMemoryLockHeirs()
    private var traces = emptySet<String>()

    /** Ce qu'écrivait la version d'avant : aucune clé ne nomme un compte. */
    private fun legacy(vararg kept: Pair<String, String>, vault: InMemorySecureStore = InMemorySecureStore()) = vault.apply {
        EncryptedConversationLockStore(this, served, iterations = 1, now = { clock }).run {
            setMasterPin("123456")
            setProtectedCode("nuage")
            setLock("c1", "1111")
            setLock("c2", "2222")
        }
        kept.forEach { (id, keepers) -> put("kernel_$id", keepers) }
    }

    private fun locks(vault: SecureStore) =
        AccountConversationLockStore(vault, served, account, { known }, heirs, { traces }, iterations = 1, now = { clock })

    private fun assertHoldsEveryCode(locks: ConversationLockStore) {
        assertThat(locks.verifyMasterPin("123456")).isTrue()
        assertThat(locks.isProtectedCode("nuage")).isTrue()
        assertThat(locks.verifyLock("c1", "1111")).isTrue()
        assertThat(locks.verifyLock("c2", "2222")).isTrue()
        assertThat(locks.lockedConversationIds).containsExactly("c1", "c2")
    }

    /** Refuse d'écrire ou d'effacer ce que [refuses] désigne, comme un coffre qui lâche en cours de route. */
    private class FailingVault(private val behind: InMemorySecureStore) : SecureStore by behind {
        var refuses: (key: String, account: String?) -> Boolean = { _, _ -> false }

        override fun put(key: String, value: String, account: String?): Boolean =
            !refuses(key, account) && behind.put(key, value, account)

        override fun remove(key: String, account: String?) {
            if (!refuses(key, account)) behind.remove(key, account)
        }
    }

    // Le partage

    @Test
    fun `the only account of the device receives everything, and nothing stays shared`() {
        known = setOf("ada")
        val vault = legacy("c1" to "ada")
        val sut = locks(vault)

        assertThat(sut.handOverSharedCodes()).isTrue()

        assertThat(vault.keys()).isEmpty()
        assertHoldsEveryCode(sut)
        assertHoldsEveryCode(locks(vault))
        assertThat(sut.shelter).isEqualTo(ConversationShelter(protectedIds = setOf("c2"), kernelIds = setOf("c1")))
    }

    @Test
    fun `every account receives its own whole copy, open or asleep, then lives its own life`() {
        val vault = legacy()
        val sut = locks(vault)

        assertThat(sut.handOverSharedCodes()).isTrue()

        assertThat(vault.keys()).isEmpty()
        assertHoldsEveryCode(sut.forAccount("ada"))
        assertHoldsEveryCode(sut.forAccount("bob"))
        sut.removeAllLocks()
        sut.forceRemoveMasterPin()
        assertThat(sut.lockedConversationIds).isEmpty()
        assertHoldsEveryCode(sut.forAccount("bob"))
    }

    @Test
    fun `wrong tries already counted still count for each account`() {
        val vault = legacy()
        EncryptedConversationLockStore(vault, served, iterations = 1, now = { clock }).let { old -> repeat(5) { old.attemptLock("c1", "0000") } }
        val sut = locks(vault)

        sut.handOverSharedCodes()

        assertThat(sut.forAccount("ada").attemptLock("c1", "1111")).isInstanceOf(PinAttemptOutcome.Throttled::class.java)
        assertThat(sut.forAccount("bob").attemptLock("c1", "1111")).isInstanceOf(PinAttemptOutcome.Throttled::class.java)
        clock += 60_000
        assertThat(sut.forAccount("ada").attemptLock("c1", "1111")).isEqualTo(PinAttemptOutcome.Granted)
    }

    @Test
    fun `an account that signs in once it is over finds nothing`() {
        val vault = legacy("c1" to "ada")
        val sut = locks(vault)
        sut.handOverSharedCodes()

        account.id = "eve"
        known = setOf("ada", "bob", "eve")

        assertThat(sut.handOverSharedCodes()).isTrue()
        assertThat(sut.hasMasterPin()).isFalse()
        assertThat(sut.isLocked("c1")).isFalse()
        assertThat(locks(vault).lockedConversationIds).isEmpty()
    }

    // Les héritiers, comptés une fois

    private fun assertHoldsNothing(locks: ConversationLockStore) {
        assertThat(locks.hasMasterPin()).isFalse()
        assertThat(locks.asksProtectedCode.value).isFalse()
        assertThat(locks.isLocked("c1")).isFalse()
        assertThat(locks.isLockedOrUnknown("c2")).isFalse()
        assertThat(locks.lockedConversationIds).isEmpty()
        assertThat(locks.shelterFor(listOf("c1", "c2")).protectedIds).isEmpty()
    }

    @Test
    fun `a newcomer gets nothing from an account already gone, and its codes stay where they are, to nobody`() {
        account.id = null
        known = emptySet()
        val vault = legacy()
        val before = vault.keys()
        assertThat(locks(vault).handOverSharedCodes()).isFalse()
        assertThat(locks(vault).isLocked("c1")).isTrue()

        account.id = "eve"
        known = setOf("eve")
        val sut = locks(vault)

        assertHoldsNothing(sut)
        assertThat(sut.handOverSharedCodes()).isFalse()
        assertHoldsNothing(locks(vault))
        assertThat(vault.keys()).isEqualTo(before)
        assertThat(vault.accounts()).isEmpty()
        assertThat(sut.holdsCodes).isFalse()
        account.id = null
        assertThat(sut.holdsCodes).isFalse()
        assertThat(sut.isLocked("c1")).isTrue()
    }

    @Test
    fun `what a newcomer sets or takes away never touches the codes that wait`() {
        account.id = null
        known = emptySet()
        val vault = legacy()
        val before = vault.keys()
        locks(vault).handOverSharedCodes()
        account.id = "eve"
        val sut = locks(vault)

        assertThat(sut.setLock("c1", "9999")).isTrue()
        assertThat(sut.verifyLock("c1", "1111")).isFalse()
        sut.removeLock("c1")
        sut.removeAllLocks()
        sut.forceRemoveMasterPin()

        assertHoldsNothing(sut)
        assertThat(vault.keys()).isEqualTo(before)
    }

    @Test
    fun `a newcomer that opens before it is over reads and receives nothing`() {
        val behind = legacy("c1" to "ada")
        val vault = FailingVault(behind)
        vault.refuses = { _, id -> id == "bob" }
        assertThat(locks(vault).handOverSharedCodes()).isFalse()

        account.id = "eve"
        known = setOf("ada", "bob", "eve")
        assertHoldsNothing(locks(vault))
        assertHoldsEveryCode(locks(vault).forAccount("bob"))

        vault.refuses = { _, _ -> false }
        assertThat(locks(vault).handOverSharedCodes()).isTrue()
        assertHoldsNothing(locks(vault))
        listOf("ada", "bob").forEach { assertHoldsEveryCode(locks(vault).forAccount(it)) }
        assertThat(behind.accounts()).containsExactly("ada", "bob")
    }

    @Test
    fun `a list written again after the count takes nobody away and adds nobody`() {
        val behind = legacy()
        val vault = FailingVault(behind)
        vault.refuses = { _, _ -> true }
        assertThat(locks(vault).handOverSharedCodes()).isFalse()

        vault.refuses = { _, _ -> false }
        account.id = "eve"
        known = setOf("eve")
        assertThat(locks(vault).handOverSharedCodes()).isTrue()

        listOf("ada", "bob").forEach { assertHoldsEveryCode(locks(vault).forAccount(it)) }
        assertHoldsNothing(locks(vault))
    }

    @Test
    fun `in a vault that cannot be listed a newcomer still finds nothing`() {
        val vault = legacy(vault = InMemorySecureStore(unlistable = true))
        locks(vault).handOverSharedCodes()

        account.id = "eve"
        known = setOf("ada", "bob", "eve")
        val sut = locks(vault)

        assertThat(sut.hasMasterPin()).isFalse()
        assertThat(sut.isLocked("c1")).isFalse()
        assertThat(sut.shelterFor(listOf("c1")).protectedIds).isEmpty()
        assertThat(sut.setLock("c1", "9999")).isTrue()
        sut.removeLock("c1")
        assertThat(sut.isLocked("c1")).isFalse()
        assertThat(sut.forAccount("bob").verifyLock("c1", "1111")).isTrue()
    }

    @Test
    fun `an account gone before the count comes back to its codes when the device still remembers it`() {
        traces = setOf("gone")
        val vault = legacy()

        assertThat(locks(vault).handOverSharedCodes()).isTrue()

        account.id = "gone"
        assertHoldsEveryCode(locks(vault))
    }

    // Le Kernel

    @Test
    fun `a chat kept without a name goes to who was open at the count, not to who is open once it can be written`() {
        account.id = "bob"
        val vault = FailingVault(legacy("c1" to "1"))
        vault.refuses = { _, _ -> true }
        assertThat(locks(vault).handOverSharedCodes()).isFalse()

        vault.refuses = { _, _ -> false }
        account.id = "ada"
        assertThat(locks(vault).shelter.kernelIds).isEmpty()
        assertThat(locks(vault).handOverSharedCodes()).isTrue()

        assertThat(locks(vault).forAccount("bob").shelter.kernelIds).containsExactly("c1")
        assertThat(locks(vault).forAccount("ada").shelter.protectedIds).containsExactly("c1", "c2")
    }

    @Test
    fun `an account only the Kernel names keeps its locks and is served, even when its Kernel left first`() {
        account.id = null
        known = emptySet()
        val behind = legacy("c1" to "gone")
        val vault = FailingVault(behind)
        vault.refuses = { key, _ -> key == "lock_c2" }
        locks(vault).countHeirs("eve")
        assertThat(locks(vault).holdsCodes).isTrue()
        assertHoldsEveryCode(locks(vault).forAccount("gone"))
        assertThat(locks(vault).handOverSharedCodes()).isFalse()
        assertThat(behind.keys()).containsExactly("lock_c2")

        account.id = "eve"
        assertHoldsNothing(locks(vault))
        vault.refuses = { _, _ -> false }
        assertThat(locks(vault).handOverSharedCodes()).isTrue()

        assertHoldsEveryCode(locks(vault).forAccount("gone"))
        assertThat(behind.accounts()).containsExactly("gone")
    }

    @Test
    fun `a chat goes only to the Kernel of who kept it there, and stays behind its code for the others`() {
        val sut = locks(legacy("c1" to "ada", "c2" to "ada,bob"))

        sut.handOverSharedCodes()

        assertThat(sut.forAccount("ada").shelter).isEqualTo(ConversationShelter(kernelIds = setOf("c1", "c2")))
        assertThat(sut.forAccount("bob").shelter)
            .isEqualTo(ConversationShelter(protectedIds = setOf("c1"), kernelIds = setOf("c2")))
    }

    @Test
    fun `an account the device no longer lists is served when a Kernel names it`() {
        known = setOf("ada")
        val sut = locks(legacy("c1" to "gone"))

        assertThat(sut.handOverSharedCodes()).isTrue()

        assertHoldsEveryCode(sut.forAccount("gone"))
        assertThat(sut.forAccount("gone").shelter.kernelIds).containsExactly("c1")
        assertThat(sut.shelter).isEqualTo(ConversationShelter(protectedIds = setOf("c1", "c2")))
    }

    @Test
    fun `a chat kept before accounts were remembered goes to the open account`() {
        val sut = locks(legacy("c1" to "1", "c2" to " "))
        account.id = "bob"

        sut.handOverSharedCodes()

        assertThat(sut.forAccount("bob").shelter.kernelIds).containsExactly("c1", "c2")
        assertThat(sut.forAccount("ada").shelter).isEqualTo(ConversationShelter(protectedIds = setOf("c1", "c2")))
    }

    @Test
    fun `with nobody signed in it goes to the only account, and to none when there are several`() {
        account.id = null
        val several = locks(legacy("c1" to "1"))
        assertThat(several.handOverSharedCodes()).isTrue()
        assertThat(several.forAccount("ada").shelter.protectedIds).containsExactly("c1", "c2")
        assertThat(several.forAccount("bob").shelter.protectedIds).containsExactly("c1", "c2")

        known = setOf("bob")
        val alone = locks(legacy("c1" to "1"))
        assertThat(alone.handOverSharedCodes()).isTrue()
        assertThat(alone.forAccount("bob").shelter.kernelIds).containsExactly("c1")
    }

    @Test
    fun `a Kernel value that cannot be read leaves the chat behind its code everywhere`() {
        val vault = legacy("c1" to "ada", vault = InMemorySecureStore(unreadableKeys = setOf("kernel_c1")))
        val sut = locks(vault)
        assertThat(sut.shelter.protectedIds).containsExactly("c1", "c2")

        assertThat(sut.handOverSharedCodes()).isTrue()

        listOf("ada", "bob").forEach {
            assertThat(sut.forAccount(it).shelter).isEqualTo(ConversationShelter(protectedIds = setOf("c1", "c2")))
            assertThat(sut.forAccount(it).verifyLock("c1", "1111")).isTrue()
        }
    }

    // Avant qu'il ne soit fini

    @Test
    fun `until it is done every account still reads the shared codes`() = runTest {
        val vault = legacy("c1" to "ada")
        val sut = locks(vault)

        assertHoldsEveryCode(sut)
        assertThat(sut.shelter.kernelIds).containsExactly("c1")
        sut.shelterFlow.test {
            assertThat(awaitItem().kernelIds).containsExactly("c1")
            account.id = "bob"
            assertThat(awaitItem()).isEqualTo(ConversationShelter(protectedIds = setOf("c1", "c2")))
            account.id = null
            assertThat(awaitItem().isPutAway("c1")).isTrue()
        }
        assertThat(sut.isLocked("c2")).isTrue()
        assertThat(sut.holdsCodes).isTrue()
    }

    @Test
    fun `what one account takes away or changes before it is done stays with the others`() {
        val vault = legacy("c2" to "bob")
        val sut = locks(vault)

        sut.removeLock("c1")
        sut.removeLock("c2")
        sut.setMasterPin("654321")
        assertThat(sut.lockedConversationIds).isEmpty()

        assertThat(sut.handOverSharedCodes()).isTrue()
        assertThat(sut.lockedConversationIds).isEmpty()
        assertThat(sut.verifyMasterPin("654321")).isTrue()
        assertHoldsEveryCode(sut.forAccount("bob"))
        assertThat(sut.forAccount("bob").shelter.kernelIds).containsExactly("c2")
    }

    @Test
    fun `shared out while nobody is signed in, a chat never looks open`() {
        account.id = null
        known = emptySet()
        traces = setOf("gone")
        val behind = legacy()
        var handOver = {}
        val sut = locks(
            object : SecureStore by behind {
                override fun get(key: String, account: String?): String? {
                    if (account == null) handOver.also { handOver = {} }()
                    return behind.get(key, account)
                }
            },
        )

        handOver = { sut.handOverSharedCodes() }
        assertThat(sut.isLocked("c1")).isTrue()
        assertThat(behind.keys()).isEmpty()
        assertThat(sut.isLocked("c1")).isTrue()
    }

    /** Comme les préférences de l'appareil : ce que le disque refuse se relit quand même, jusqu'au prochain lancement. */
    private class RefusingMemory(private val behind: LockHeirsMemory) : LockHeirsMemory by behind {
        var refuses = true
        override fun keep(heirs: LockHeirs): Boolean = behind.keep(heirs) && !refuses
    }

    @Test
    fun `heirs that could not be written down receive nothing yet, and a newcomer never becomes one`() {
        val memory = RefusingMemory(heirs)
        val vault = legacy()
        val sut = AccountConversationLockStore(vault, served, account, { known }, memory, iterations = 1, now = { clock })

        assertThat(sut.handOverSharedCodes()).isFalse()
        assertThat(sut.handOverSharedCodes()).isFalse()
        assertThat(vault.accounts()).isEmpty()
        assertHoldsEveryCode(sut)

        sut.countHeirs("eve")
        account.id = "eve"
        known = setOf("ada", "bob", "eve")
        assertHoldsNothing(sut)

        memory.refuses = false
        assertThat(sut.handOverSharedCodes()).isTrue()
        assertThat(vault.accounts()).containsExactly("ada", "bob")
    }

    @Test
    fun `the open account that signs in again while the list cannot be read was there before`() {
        known = null
        val vault = legacy()
        val sut = locks(vault)

        sut.countHeirs("ada")
        assertHoldsEveryCode(sut)
        known = emptySet()

        assertThat(sut.handOverSharedCodes()).isTrue()
        assertHoldsEveryCode(locks(vault))
    }

    @Test
    fun `a chat kept in the Kernel without a name never goes to a newcomer`() {
        account.id = null
        known = null
        val vault = legacy("c1" to LockKeys.KEPT)
        locks(vault).countHeirs("eve")
        account.id = "eve"
        known = setOf("ada", "eve")

        assertThat(locks(vault).handOverSharedCodes()).isTrue()

        assertThat(locks(vault).forAccount("ada").shelter.kernelIds).containsExactly("c1")
        assertHoldsNothing(locks(vault))
    }

    // Refus, reprise

    @Test
    fun `stopped halfway, no chat opens, and starting again finishes`() {
        val behind = legacy("c1" to "ada")
        val vault = FailingVault(behind)
        vault.refuses = { key, id -> key == "lock_c2" && id == "bob" }
        val sut = locks(vault)

        assertThat(sut.handOverSharedCodes()).isFalse()

        assertThat(behind.keys()).containsExactly("lock_c2")
        listOf("ada", "bob").forEach { assertHoldsEveryCode(locks(vault).forAccount(it)) }

        vault.refuses = { _, _ -> false }
        assertThat(locks(vault).handOverSharedCodes()).isTrue()
        assertThat(behind.keys()).isEmpty()
        listOf("ada", "bob").forEach { assertHoldsEveryCode(locks(vault).forAccount(it)) }
    }

    @Test
    fun `starting again never brings back a lock taken away, nor an old code over a new one`() {
        val behind = legacy()
        val vault = FailingVault(behind)
        vault.refuses = { key, id -> key.startsWith("lock_") && id == "bob" }
        val sut = locks(vault)
        assertThat(sut.handOverSharedCodes()).isFalse()

        sut.setLock("c1", "9999")
        sut.removeLock("c2")
        assertThat(sut.isLocked("c2")).isTrue()

        vault.refuses = { _, _ -> false }
        sut.removeLock("c2")
        assertThat(sut.isLocked("c2")).isFalse()
        assertThat(locks(vault).handOverSharedCodes()).isTrue()

        assertThat(sut.lockedConversationIds).containsExactly("c1")
        assertThat(sut.verifyLock("c1", "9999")).isTrue()
        assertHoldsEveryCode(sut.forAccount("bob"))
    }

    @Test
    fun `an account forgotten between two tries still receives the rest`() {
        val behind = legacy()
        val vault = FailingVault(behind)
        vault.refuses = { key, _ -> key == "lock_c2" }
        assertThat(locks(vault).handOverSharedCodes()).isFalse()

        vault.refuses = { _, _ -> false }
        known = setOf("ada")
        assertThat(locks(vault).handOverSharedCodes()).isTrue()

        assertHoldsEveryCode(locks(vault).forAccount("bob"))
    }

    // Ce qui ne se lit pas

    @Test
    fun `an unreadable account list counts nobody, and the open account still reads the shared codes`() {
        val vault = legacy()
        val before = vault.keys()
        val sut = locks(vault)

        known = null
        assertThat(sut.handOverSharedCodes()).isFalse()
        assertThat(heirs.read()).isNull()
        assertHoldsEveryCode(sut)
        assertThat(sut.holdsCodes).isTrue()
        assertThat(vault.keys()).isEqualTo(before)

        known = setOf("bob")
        assertThat(sut.handOverSharedCodes()).isTrue()
        listOf("ada", "bob").forEach { assertHoldsEveryCode(sut.forAccount(it)) }
    }

    @Test
    fun `a vault that does not open moves nothing`() {
        val behind = legacy()
        val shut = object : SecureStore by behind {
            var answers = false
            override fun get(key: String, account: String?) = if (answers) behind.get(key, account) else null
            override fun read(key: String, account: String?) = if (answers) behind.read(key, account) else SecureRead.Unreadable
            override fun readableKeys(account: String?) = if (answers) behind.readableKeys(account) else null
            override fun accounts() = if (answers) behind.accounts() else null
            override fun condition(account: String?) = if (answers) VaultCondition.READABLE else VaultCondition.SHUT
            override fun put(key: String, value: String, account: String?) = answers && behind.put(key, value, account)
            override fun remove(key: String, account: String?) {
                if (answers) behind.remove(key, account)
            }
        }
        val sut = locks(shut)

        assertThat(sut.handOverSharedCodes()).isFalse()
        assertThat(sut.sealsContentOf("c1")).isTrue()
        assertThat(behind.accounts()).isEmpty()

        shut.answers = true
        assertThat(sut.handOverSharedCodes()).isTrue()
        assertHoldsEveryCode(sut)
    }

    @Test
    fun `one code that cannot be read stays set for everyone and does not hold the others back`() {
        val vault = legacy(vault = InMemorySecureStore(unreadableKeys = setOf("lock_c1", "master_pin", "attempts_lock_c2")))
        vault.put("attempts_lock_c2", "whatever")
        val sut = locks(vault)

        assertThat(sut.handOverSharedCodes()).isTrue()

        assertThat(vault.keys()).isEmpty()
        listOf("ada", "bob").map(sut::forAccount).forEach {
            assertThat(it.isLocked("c1")).isTrue()
            assertThat(it.verifyLock("c1", "1111")).isFalse()
            assertThat(it.verifyLock("c2", "2222")).isTrue()
            assertThat(it.hasMasterPin()).isTrue()
            assertThat(it.verifyMasterPin("123456")).isFalse()
        }
    }

    @Test
    fun `a vault that cannot be listed shares what it can name, and closes the rest chat by chat`() {
        val vault = legacy(vault = InMemorySecureStore(unlistable = true))
        val sut = locks(vault)

        assertThat(sut.handOverSharedCodes()).isFalse()

        assertThat(vault.get("master_pin")).isNull()
        assertThat(vault.get("master_pin", "bob")).isNotNull()
        listOf("ada", "bob").map(sut::forAccount).forEach {
            assertThat(it.verifyMasterPin("123456")).isTrue()
            assertThat(it.shelterFor(listOf("c1", "free")).protectedIds).containsExactly("c1")
        }
        sut.removeLock("c1")
        assertThat(sut.isLocked("c1")).isFalse()
        assertThat(sut.forAccount("bob").verifyLock("c1", "1111")).isTrue()
    }

    @Test
    fun `a device that never had a code has nothing to share`() {
        val vault = InMemorySecureStore()

        assertThat(locks(vault).handOverSharedCodes()).isTrue()
        assertThat(vault.accounts()).isEmpty()
        assertThat(vault.keys()).isEmpty()
    }
}
