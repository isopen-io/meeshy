package me.meeshy.sdk.lock

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.security.InMemorySecureStore
import me.meeshy.sdk.model.security.SecureRead
import me.meeshy.sdk.model.security.SecureStore
import org.junit.Test

/** Ce qu'une liste de fichiers sait du verrou d'une conversation (#26286). */
class ConversationSealTest {

    @Test
    fun `une conversation verrouillée se dit verrouillée, une autre ouverte`() {
        val locks = InMemoryConversationLockStore().apply { setLock("secrete", "1234") }
        assertThat(locks.sealOf("secrete")).isEqualTo(ConversationSeal.LOCKED)
        assertThat(locks.sealOf("autre")).isEqualTo(ConversationSeal.OPEN)
    }

    @Test
    fun `un coffre illisible ne dit pas ouvert`() {
        val vault = object : SecureStore by InMemorySecureStore() {
            override fun read(key: String, account: String?): SecureRead = SecureRead.Unreadable
        }
        assertThat(EncryptedConversationLockStore(vault).sealOf("c1")).isEqualTo(ConversationSeal.UNKNOWN)
    }
}
