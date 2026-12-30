package me.meeshy.app.navigation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.chat.ChatRouterBus
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.ConversationUnlockSessionStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.InMemoryOpenAccount
import me.meeshy.sdk.lock.KernelConversations
import me.meeshy.sdk.lock.KernelDoor
import me.meeshy.sdk.model.security.InMemorySecureStore
import org.junit.Test

/** #26785 : un coffre abîmé n'ouvre pas la porte du fil. Ce qui ne se lit pas compte comme verrouillé. */
class ChatLockGateViewModelTest {

    private val served = MutableStateFlow(true)

    private fun reopened(vault: InMemorySecureStore, prepare: ConversationLockStore.() -> Unit = {}): ConversationLockStore {
        InMemoryConversationLockStore(served, vault).prepare()
        return InMemoryConversationLockStore(served, vault)
    }

    private fun gate(locks: ConversationLockStore, session: ConversationUnlockSessionStore = ConversationUnlockSessionStore()) =
        ChatLockGateViewModel(
            lockStore = locks,
            unlockSession = session,
            chats = ChatRouterBus(),
            kernel = KernelConversations(locks, session),
            door = KernelDoor(),
        )

    @Test
    fun `an unreadable lock keeps its thread closed, and only its own`() = runTest {
        val sut = gate(reopened(InMemorySecureStore(unlistable = true, unreadableKeys = setOf("lock_a"))))

        assertThat(sut.isAdmitted("a")).isFalse()
        assertThat(sut.admitted("a").first()).isFalse()
        assertThat(sut.admitted("free").first()).isTrue()
    }

    @Test
    fun `a vault that no longer lists its entries still asks for the code of a locked thread`() = runTest {
        val sut = gate(reopened(InMemorySecureStore(unlistable = true)) { setLock("a", "1234") })

        assertThat(sut.admitted("a").first()).isFalse()
        "1234".forEach { sut.onDigit("a", it.digitToInt()) }

        assertThat(sut.admitted("a").first()).isTrue()
    }

    @Test
    fun `a chat kept in the Kernel still asks for the Kernel when the vault no longer lists its entries`() {
        val sut = gate(
            reopened(InMemorySecureStore(unlistable = true)) {
                setLock("a", "1234")
                moveToKernel("a")
            },
        )

        assertThat(sut.isKeptInKernel("a")).isTrue()
        assertThat(sut.staysInKernel("a")).isTrue()
    }

    @Test
    fun `a chat another account keeps in its Kernel asks for its own code here, never for this account's Kernel`() = runTest {
        val account = InMemoryOpenAccount("ada")
        val locks = InMemoryConversationLockStore(served, account = account).apply {
            setLock("a", "1234")
            moveToKernel("a")
        }
        account.id = "bob"
        val sut = gate(locks)

        assertThat(sut.isAdmitted("a")).isFalse()
        assertThat(sut.isKeptInKernel("a")).isFalse()
        assertThat(sut.keptInKernel("a").first()).isFalse()
        "1234".forEach { sut.onDigit("a", it.digitToInt()) }

        assertThat(sut.isAdmitted("a")).isTrue()
    }

    @Test
    fun `a vault lost as a whole keeps no thread closed`() = runTest {
        val sut = gate(reopened(InMemorySecureStore(allUnreadable = true)))

        assertThat(sut.isAdmitted("a")).isTrue()
        assertThat(sut.admitted("a").first()).isTrue()
    }
}
