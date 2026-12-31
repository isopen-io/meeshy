package me.meeshy.sdk.lock

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import org.junit.Test

class ConversationUnlockSessionStoreTest {

    @Test
    fun `un code accepte vaut pour la session`() {
        val sut = ConversationUnlockSessionStore()
        assertThat(sut.admits("c1", isLocked = true)).isFalse()
        sut.unlock("c1")
        assertThat(sut.admits("c1", isLocked = true)).isTrue()
    }

    @Test
    fun `la deconnexion efface les ouvertures`() = runTest {
        val sut = ConversationUnlockSessionStore()
        sut.unlock("c1")
        sut.clear()
        assertThat(sut.admits("c1", isLocked = true)).isFalse()
    }

    @Test
    fun `un verrou repose redemande son code`() {
        val sut = ConversationUnlockSessionStore()
        sut.unlock("c1")
        sut.revoke("c1")
        assertThat(sut.admits("c1", isLocked = true)).isFalse()
    }

    @Test
    fun `un code accepte sous un compte n'ouvre rien sous un autre`() = runTest {
        val account = InMemoryOpenAccount("ada")
        val sut = ConversationUnlockSessionStore(account)
        sut.session.test {
            assertThat(awaitItem().admits("c1", isLocked = true)).isFalse()
            sut.unlock("c1")
            assertThat(awaitItem().admits("c1", isLocked = true)).isTrue()

            account.id = "bob"
            assertThat(sut.admits("c1", isLocked = true)).isFalse()
            assertThat(sut.session.value.admits("c1", isLocked = true)).isFalse()
            assertThat(awaitItem().admits("c1", isLocked = true)).isFalse()

            account.id = null
            assertThat(sut.admits("c1", isLocked = true)).isFalse()
            cancelAndIgnoreRemainingEvents()
        }
    }
}
