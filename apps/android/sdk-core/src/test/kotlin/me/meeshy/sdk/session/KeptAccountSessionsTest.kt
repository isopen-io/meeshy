package me.meeshy.sdk.session

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.auth.InMemorySavedAccountsStore
import me.meeshy.sdk.auth.SavedAccountsStore
import me.meeshy.sdk.model.auth.SavedAccount
import me.meeshy.sdk.model.auth.ServerEnvironment
import me.meeshy.sdk.model.security.InMemorySecureStore
import me.meeshy.sdk.model.security.SecureStore
import me.meeshy.sdk.net.EncryptedTokenStore
import org.junit.Test

/** #20761 — combien de comptes se rouvrent ici sans mot de passe : un coffre muet ne répond pas « aucun ». */
class KeptAccountSessionsTest {

    private val accounts = InMemorySavedAccountsStore(listOf("ada", "bob").map(::account))

    private fun kept(vault: SecureStore, accounts: SavedAccountsStore = this.accounts) =
        DeviceKeptAccountSessions(EncryptedTokenStore(vault), accounts).ids()

    private fun account(id: String, keepsSession: Boolean = true, origin: String? = ServerEnvironment.PRODUCTION.origin) =
        SavedAccount(id, id, displayName = null, avatarUrl = null, lastActiveAtMillis = 1L, keepsSession = keepsSession, serverOrigin = origin)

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
    fun `an account the picker cannot reopen keeps nothing, even with its tokens`() {
        val vault = InMemorySecureStore().apply { listOf("ada", "bob", "eve").forEach { put("jwt", "j", it) } }
        val accounts = InMemorySavedAccountsStore(listOf(account("ada"), account("bob", origin = null), account("eve", keepsSession = false)))

        assertThat(kept(vault, accounts)).containsExactly("ada")
    }

    @Test
    fun `a vault that cannot be read never says that no account is kept`() {
        assertThat(kept(InMemorySecureStore(allUnreadable = true))).isNull()
        assertThat(kept(InMemorySecureStore(unreadableKeys = setOf("user_id")))).isNull()
        assertThat(kept(InMemorySecureStore(unreadableKeys = setOf("bob.session_token")))).isNull()
    }
}
