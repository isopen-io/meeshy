package me.meeshy.sdk.lock

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.auth.InMemorySavedAccountsStore
import me.meeshy.sdk.auth.SavedAccountsStore
import me.meeshy.sdk.model.auth.SavedAccount
import me.meeshy.sdk.model.security.InMemorySecureStore
import me.meeshy.sdk.model.security.SecureStore
import me.meeshy.sdk.net.EncryptedTokenStore
import org.junit.Test

/** #20764 : à qui remettre les codes communs. « On ne sait pas » n'est pas « personne ». */
class KnownAccountsTest {

    private val listed = InMemorySavedAccountsStore(listOf("ada", "bob").map(::account))

    private fun known(vault: SecureStore, accounts: SavedAccountsStore = listed) =
        DeviceKnownAccounts(EncryptedTokenStore(vault), accounts).ids()

    private fun account(id: String) =
        SavedAccount(id, id, displayName = null, avatarUrl = null, lastActiveAtMillis = 1L)

    @Test
    fun `every listed account counts, signed in or not`() {
        assertThat(known(InMemorySecureStore().apply { put("jwt", "j", "ada") })).containsExactly("ada", "bob")
        assertThat(known(InMemorySecureStore())).containsExactly("ada", "bob")
        assertThat(known(InMemorySecureStore(), InMemorySavedAccountsStore(emptyList()))).isEmpty()
    }

    @Test
    fun `a token vault that cannot be read does not say who is open`() {
        assertThat(known(InMemorySecureStore(allUnreadable = true))).isNull()
        assertThat(known(InMemorySecureStore(unreadableKeys = setOf("user_id")))).isNull()
    }

    @Test
    fun `a damaged list is not an empty list`() {
        val damaged = object : SavedAccountsStore by InMemorySavedAccountsStore(emptyList()) {
            override val isReadable = false
        }

        assertThat(known(InMemorySecureStore(), damaged)).isNull()
    }
}
