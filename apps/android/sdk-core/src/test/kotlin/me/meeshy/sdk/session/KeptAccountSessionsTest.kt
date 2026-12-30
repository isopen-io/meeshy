package me.meeshy.sdk.session

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.auth.InMemorySavedAccountsStore
import me.meeshy.sdk.model.auth.SavedAccount
import me.meeshy.sdk.model.security.InMemorySecureStore
import me.meeshy.sdk.model.security.SecureStore
import me.meeshy.sdk.net.EncryptedTokenStore
import org.junit.Test

/** #20761 — combien de comptes se rouvrent ici sans mot de passe : un coffre muet ne répond pas « aucun ». */
class KeptAccountSessionsTest {

    private val accounts = InMemorySavedAccountsStore(listOf("ada", "bob").map(::account))

    private fun kept(vault: SecureStore) = DeviceKeptAccountSessions(EncryptedTokenStore(vault), accounts).ids()

    private fun account(id: String) =
        SavedAccount(id = id, username = id, displayName = null, avatarUrl = null, lastActiveAtMillis = 1L)

    @Test
    fun `every account that still holds its tokens counts, the open one even before it is remembered`() {
        val vault = InMemorySecureStore().apply {
            put("jwt", "jb", "bob")
            put("user_id", "new")
            put("jwt", "jn", "new")
        }

        assertThat(kept(vault)).containsExactly("bob", "new")
    }

    @Test
    fun `no token left, no account is kept`() {
        assertThat(kept(InMemorySecureStore())).isEmpty()
    }

    @Test
    fun `a vault that cannot be read never says that no account is kept`() {
        assertThat(kept(InMemorySecureStore(allUnreadable = true))).isNull()
        assertThat(kept(InMemorySecureStore(unreadableKeys = setOf("user_id")))).isNull()
        assertThat(kept(InMemorySecureStore(unreadableKeys = setOf("bob.session_token")))).isNull()
    }
}
