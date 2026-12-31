package me.meeshy.sdk.lock

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.lock.ConversationShelter
import me.meeshy.sdk.model.lock.PinAttemptOutcome
import me.meeshy.sdk.model.security.InMemorySecureStore
import me.meeshy.sdk.model.security.SecureRead
import org.junit.Test

/** #20764 : chaque compte a son espace de codes, et deux comptes du même appareil ne partagent rien. */
class AccountConversationLockStoreTest {

    private val served = MutableStateFlow(true)
    private val vault = InMemorySecureStore()
    private val account = InMemoryOpenAccount("ada")
    private var known: Set<String>? = setOf("ada", "bob")
    private var clock = 1_800_000_000_000L

    private fun relaunched(): AccountConversationLockStore =
        AccountConversationLockStore(vault, served, account, { known }, InMemoryLockHeirs(), iterations = 1, now = { clock })

    private val sut = relaunched()

    private fun ConversationLockStore.protect(pin: String, code: String, search: String) {
        setMasterPin(pin)
        setProtectedCode(search)
        setLock("shared", code)
        setLock("kept", code)
        check(moveToKernel("kept"))
    }

    private fun assertAdaIsWhole(locks: ConversationLockStore = sut) {
        assertThat(locks.verifyMasterPin("111111")).isTrue()
        assertThat(locks.isProtectedCode("nuage")).isTrue()
        assertThat(locks.verifyLock("shared", "1111")).isTrue()
        assertThat(locks.shelter).isEqualTo(ConversationShelter(protectedIds = setOf("shared"), kernelIds = setOf("kept")))
    }

    // Deux comptes

    @Test
    fun `the second account sees none of the first one's codes`() {
        sut.protect("111111", "1111", "nuage")

        account.id = "bob"

        assertThat(sut.hasMasterPin()).isFalse()
        assertThat(sut.masterPinConfigured.value).isFalse()
        assertThat(sut.asksProtectedCode.value).isFalse()
        assertThat(sut.isLocked("shared")).isFalse()
        assertThat(sut.isLockedOrUnknown("shared")).isFalse()
        assertThat(sut.lockedConversationIds).isEmpty()
        assertThat(sut.lockCount.value).isEqualTo(0)
        assertThat(sut.shelter).isEqualTo(ConversationShelter())
        assertThat(sut.shelterFor(listOf("shared", "kept"))).isEqualTo(ConversationShelter())
    }

    @Test
    fun `each account sets its own codes, on the same chat too, and finds them again`() {
        sut.protect("111111", "1111", "nuage")
        account.id = "bob"

        sut.setMasterPin("222222")
        sut.setProtectedCode("orage")
        sut.setLock("shared", "2222")

        assertThat(sut.verifyLock("shared", "1111")).isFalse()
        assertThat(sut.verifyLock("shared", "2222")).isTrue()
        assertThat(sut.verifyMasterPin("111111")).isFalse()
        assertThat(sut.isProtectedCode("nuage")).isFalse()
        account.id = "ada"
        assertAdaIsWhole()
        assertAdaIsWhole(relaunched())
        account.id = "bob"
        assertThat(relaunched().verifyMasterPin("222222")).isTrue()
    }

    @Test
    fun `wrong tries of one account never make the other one wait`() {
        sut.protect("111111", "1111", "nuage")
        account.id = "bob"
        sut.setLock("shared", "2222")
        sut.setMasterPin("222222")

        repeat(5) { sut.attemptLock("shared", "0000") }
        repeat(5) { sut.attemptMasterPin("000000") }
        assertThat(sut.attemptLock("shared", "2222")).isInstanceOf(PinAttemptOutcome.Throttled::class.java)

        account.id = "ada"
        assertThat(sut.attemptLock("shared", "1111")).isEqualTo(PinAttemptOutcome.Granted)
        assertThat(sut.attemptMasterPin("111111")).isEqualTo(PinAttemptOutcome.Granted)
    }

    @Test
    fun `unlocking everything, or losing its Kernel, touches only the account that asked`() {
        sut.protect("111111", "1111", "nuage")
        account.id = "bob"
        sut.protect("222222", "2222", "orage")

        sut.removeLocksOutsideKernel()
        assertThat(sut.shelter).isEqualTo(ConversationShelter(kernelIds = setOf("kept")))
        sut.removeFromKernel("kept")
        assertThat(sut.shelter).isEqualTo(ConversationShelter(protectedIds = setOf("kept")))
        sut.moveToKernel("kept")
        sut.releaseKernelConversations()
        sut.removeLock("kept")
        sut.removeAllLocks()
        sut.forceRemoveMasterPin()

        assertThat(sut.lockedConversationIds).isEmpty()
        assertThat(sut.hasMasterPin()).isFalse()
        account.id = "ada"
        assertAdaIsWhole()
        assertAdaIsWhole(relaunched())
    }

    @Test
    fun `everything a screen follows moves with the open account`() = runTest {
        sut.protect("111111", "1111", "nuage")

        sut.lockedConversationIdsFlow.test {
            assertThat(awaitItem()).containsExactly("shared", "kept")
            account.id = "bob"
            assertThat(awaitItem()).isEmpty()
            sut.setLock("shared", "2222")
            assertThat(awaitItem()).containsExactly("shared")
        }
        sut.shelterFlow.test {
            assertThat(awaitItem().protectedIds).containsExactly("shared")
            account.id = "ada"
            assertThat(awaitItem().kernelIds).containsExactly("kept")
        }
        sut.masterPinConfigured.test {
            assertThat(awaitItem()).isTrue()
            account.id = "bob"
            assertThat(awaitItem()).isFalse()
        }
        sut.asksProtectedCode.test {
            assertThat(awaitItem()).isFalse()
            account.id = "ada"
            assertThat(awaitItem()).isTrue()
        }
        sut.lockCount.test {
            assertThat(awaitItem()).isEqualTo(2)
            account.id = "bob"
            assertThat(awaitItem()).isEqualTo(1)
        }
    }

    // Un compte nommé

    @Test
    fun `a push is judged by the codes of the account it is for`() {
        account.id = "bob"
        sut.setLock("shared", "2222")
        account.id = "ada"

        assertThat(sut.forAccount("bob").sealsContentOf("shared")).isTrue()
        assertThat(sut.forAccount("ada").sealsContentOf("shared")).isFalse()
        assertThat(sut.sealsContentOf("shared")).isFalse()
        assertThat(sut.forAccount(null).sealsContentOf("shared")).isTrue()
        assertThat(sut.forAccount(" ").sealsContentOf("shared")).isTrue()
    }

    // Personne, ou un invité

    @Test
    fun `with nobody signed in every chat an account locked stays closed, and the others open`() = runTest {
        sut.protect("111111", "1111", "nuage")
        account.id = "bob"
        sut.setLock("mine", "2222")

        account.id = null

        assertThat(sut.isLocked("shared")).isTrue()
        assertThat(sut.isLocked("mine")).isTrue()
        assertThat(sut.isLocked("free")).isFalse()
        assertThat(sut.sealsContentOf("free")).isFalse()
        assertThat(sut.lockedConversationIdsFlow.value).containsExactly("shared", "kept", "mine")
        assertThat(sut.shelter).isEqualTo(ConversationShelter(protectedIds = setOf("shared", "mine"), kernelIds = setOf("kept")))
        sut.shelterFlow.test { assertThat(awaitItem()).isEqualTo(sut.shelter) }
        assertThat(sut.hasMasterPin()).isTrue()
    }

    @Test
    fun `with nobody signed in no code is set, tried or taken away`() {
        sut.protect("111111", "1111", "nuage")
        val before = vault.accountKeys("ada")
        account.id = null

        assertThat(sut.setMasterPin("333333")).isFalse()
        assertThat(sut.setLock("shared", "3333")).isFalse()
        assertThat(sut.setLock("free", "3333")).isFalse()
        assertThat(sut.setProtectedCode("soleil")).isFalse()
        assertThat(sut.moveToKernel("shared")).isFalse()
        assertThat(sut.attemptLock("shared", "1111")).isEqualTo(PinAttemptOutcome.Rejected())
        sut.removeLock("shared")
        sut.removeAllLocks()
        sut.removeLocksOutsideKernel()
        sut.releaseKernelConversations()
        sut.removeFromKernel("kept")
        sut.forceRemoveMasterPin()
        sut.removeProtectedCode()

        assertThat(vault.accountKeys("ada")).isEqualTo(before)
        assertThat(vault.keys()).isEmpty()
        account.id = "ada"
        assertAdaIsWhole()
    }

    @Test
    fun `with nobody signed in a vault that cannot be read seals every chat`() {
        account.id = null
        val shut = AccountConversationLockStore(InMemorySecureStore(allUnreadable = true), served, account, { known }, InMemoryLockHeirs())

        assertThat(shut.sealsContentOf("c1")).isTrue()
        assertThat(shut.isLocked("c1")).isFalse()
        assertThat(AccountConversationLockStore(InMemorySecureStore(unlistable = true), served, account, { known }, InMemoryLockHeirs()).sealsContentOf("c1"))
            .isTrue()
    }

    // Ce que l'appareil porte

    @Test
    fun `the device holds codes as long as one account has some, open or not`() = runTest {
        assertThat(sut.holdsCodes).isFalse()
        sut.setLock("shared", "1111")

        sut.holdsCodesFlow.test {
            assertThat(awaitItem()).isTrue()
            account.id = "bob"
            assertThat(sut.holdsCodes).isTrue()
            account.id = null
            assertThat(sut.holdsCodes).isTrue()
            expectNoEvents()
            account.id = "ada"
            sut.removeLock("shared")
            assertThat(awaitItem()).isFalse()
        }
        assertThat(sut.holdsCodes).isFalse()
    }

    @Test
    fun `an account that left the device keeps its codes, and they no longer count`() {
        sut.setLock("c1", "1111")
        account.id = "bob"
        known = setOf("bob")

        assertThat(sut.holdsCodes).isFalse()
        account.id = null
        assertThat(sut.holdsCodes).isFalse()
        assertThat(sut.isLocked("c1")).isTrue()

        known = null
        assertThat(sut.holdsCodes).isTrue()

        known = setOf("ada", "bob")
        assertThat(sut.forAccount("ada").verifyLock("c1", "1111")).isTrue()
        assertThat(sut.holdsCodes).isTrue()
    }

    @Test
    fun `a vault that cannot be listed holds codes`() {
        val damaged = InMemorySecureStore(unlistable = true)

        assertThat(AccountConversationLockStore(damaged, served, account, { known }, InMemoryLockHeirs()).holdsCodes).isTrue()
        assertThat(relaunched().holdsCodes).isFalse()
    }

    // Un coffre recréé

    @Test
    fun `lost codes are said once to each account that had its own`() {
        val lost = InMemorySecureStore(allUnreadable = true)
        val sut = AccountConversationLockStore(lost, served, account, { known }, InMemoryLockHeirs(), iterations = 1)

        assertThat(sut.acknowledgeLostLocks()).isTrue()
        assertThat(sut.acknowledgeLostLocks()).isFalse()
        assertThat(sut.sealsContentOf("c1")).isFalse()
        assertThat(sut.forAccount("bob").sealsContentOf("c1")).isTrue()

        account.id = "bob"
        assertThat(sut.acknowledgeLostLocks()).isTrue()
        assertThat(sut.acknowledgeLostLocks()).isFalse()
    }

    @Test
    fun `a loss the whole device already acknowledged is not said again`() {
        val lost = InMemorySecureStore(allUnreadable = true).apply { acknowledgeRecovery(null) }
        val sut = AccountConversationLockStore(lost, served, account, { known }, InMemoryLockHeirs(), iterations = 1)

        assertThat(sut.sealsContentOf("c1")).isFalse()
        assertThat(sut.hasMasterPin()).isFalse()
        assertThat(sut.acknowledgeLostLocks()).isFalse()
    }

    private fun InMemorySecureStore.accountKeys(id: String) = keys(id).associateWith { read(it, id) as SecureRead.Present }
}
