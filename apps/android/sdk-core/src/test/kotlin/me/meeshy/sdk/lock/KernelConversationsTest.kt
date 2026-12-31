package me.meeshy.sdk.lock

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.runTest
import org.junit.Test

/** Un chat rangé dans le Kernel s'ouvre derrière son code, pour une ouverture (#26785). */
class KernelConversationsTest {

    private val served = MutableStateFlow(true)
    private val locks = InMemoryConversationLockStore(served).apply {
        setMasterPin("123456")
        setLock("c1", "1111")
        setLock("c2", "2222")
    }
    private val session = ConversationUnlockSessionStore()
    private val kernel = KernelConversations(locks, session)

    private fun opens(id: String) = session.admits(id, locks.isLocked(id))

    @Test
    fun `ranger un chat oublie le code deja accepte`() {
        session.unlock("c1")

        assertThat(kernel.moveIn("c1")).isTrue()
        assertThat(opens("c1")).isFalse()
    }

    @Test
    fun `du Kernel il s'ouvre sans son code, pour une seule ouverture`() {
        kernel.moveIn("c1")

        assertThat(kernel.admit("c1")).isTrue()
        assertThat(opens("c1")).isTrue()
        kernel.closed("c1")
        assertThat(opens("c1")).isFalse()
    }

    @Test
    fun `un chat que le Kernel ne range pas ne s'ouvre jamais sans son code`() {
        assertThat(kernel.admit("c1")).isFalse()
        assertThat(opens("c1")).isFalse()
    }

    @Test
    fun `fermer un chat ouvert par son code ne le redemande pas`() {
        session.unlock("c2")

        kernel.closed("c2")

        assertThat(opens("c2")).isTrue()
    }

    @Test
    fun `sorti du Kernel il redevient protege et redemande son code`() {
        kernel.moveIn("c1")
        kernel.admit("c1")

        kernel.takeOut("c1")

        assertThat(locks.shelter.protectedIds).containsExactly("c1", "c2")
        assertThat(opens("c1")).isFalse()
        assertThat(locks.verifyLock("c1", "1111")).isTrue()
    }

    @Test
    fun `un Kernel detruit rend tout et referme ce qu'il avait ouvert`() {
        kernel.moveIn("c1")
        kernel.admit("c1")

        kernel.release()

        assertThat(locks.shelter.kernelIds).isEmpty()
        assertThat(locks.shelter.protectedIds).containsExactly("c1", "c2")
        assertThat(opens("c1")).isFalse()
    }

    @Test
    fun `le Kernel d'un compte n'ouvre pas le chat qu'un autre compte a range`() {
        val account = InMemoryOpenAccount("ada")
        val spaces = InMemoryConversationLockStore(served, account = account).apply { setLock("c1", "1111") }
        val session = ConversationUnlockSessionStore(account)
        val sut = KernelConversations(spaces, session)
        assertThat(sut.moveIn("c1")).isTrue()

        account.id = "bob"
        assertThat(sut.admit("c1")).isFalse()
        sut.release()

        assertThat(session.admits("c1", isLocked = true)).isFalse()
        account.id = "ada"
        assertThat(spaces.shelter.kernelIds).containsExactly("c1")
    }

    @Test
    fun `ce que le Kernel d'un compte a ouvert reste ferme a l'autre, qui l'a range aussi, et se referme chez le premier`() = runTest {
        val account = InMemoryOpenAccount("ada")
        val spaces = InMemoryConversationLockStore(served, account = account)
        val session = ConversationUnlockSessionStore(account)
        val sut = KernelConversations(spaces, session)
        listOf("bob", "ada").forEach {
            account.id = it
            spaces.setLock("c1", "1111")
            sut.moveIn("c1")
        }
        sut.admit("c1")

        account.id = "bob"
        assertThat(session.admits("c1", isLocked = true)).isFalse()
        sut.closed("c1")
        sut.clear()

        account.id = "ada"
        assertThat(session.admits("c1", isLocked = true)).isFalse()
    }

    @Test
    fun `la session finie, un laissez-passer du Kernel ne vaut plus`() = runTest {
        kernel.moveIn("c1")
        kernel.admit("c1")

        kernel.clear()
        assertThat(opens("c1")).isFalse()

        kernel.takeOut("c1")
        session.unlock("c1")
        kernel.closed("c1")
        assertThat(opens("c1")).isTrue()
    }

    @Test
    fun `sans verrou ou sans Kernel rien ne se range`() {
        assertThat(kernel.moveIn("libre")).isFalse()
        served.value = false
        assertThat(kernel.moveIn("c1")).isFalse()
        assertThat(locks.shelter.protectedIds).containsExactly("c1", "c2")
    }
}
