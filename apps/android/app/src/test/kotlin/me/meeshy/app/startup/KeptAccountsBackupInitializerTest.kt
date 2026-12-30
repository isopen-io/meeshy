package me.meeshy.app.startup

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import me.meeshy.sdk.auth.InMemorySavedAccountsStore
import me.meeshy.sdk.auth.KeptAccountsBackup
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.model.auth.SavedAccount
import me.meeshy.sdk.net.AccountShelf
import me.meeshy.sdk.net.AccountTokens
import me.meeshy.sdk.net.BackedUpAccount
import me.meeshy.sdk.net.BackedUpSession
import me.meeshy.sdk.net.BackedUpTokenStore
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.SessionBackup
import me.meeshy.sdk.net.SessionBackupConsent
import org.junit.Test

/** #26891 : poser un premier code de chat retire de la sauvegarde tous les comptes gardés, sans attendre le prochain lancement. */
class KeptAccountsBackupInitializerTest {

    private class Shelf : AccountShelf {
        val held = MutableStateFlow(emptySet<String>())
        override suspend fun readAll(): List<BackedUpAccount> = emptyList()
        override fun save(account: BackedUpAccount) = held.update { it + account.userId }
        override fun erase(userId: String) = held.update { it - userId }
    }

    private class Backup : SessionBackup {
        val held = MutableStateFlow<BackedUpSession?>(null)
        override suspend fun read(): BackedUpSession? = held.value
        override fun save(session: BackedUpSession) { held.value = session }
        override fun erase() { held.value = null }
    }

    @Test
    fun `a first chat code empties both backups, and the last one gone fills them again`() = runBlocking<Unit> {
        val shelf = Shelf()
        val backup = Backup()
        val locks = InMemoryConversationLockStore()
        val vault = InMemoryTokenStore(jwt = "jwt-me", sessionToken = "sess-me", userId = "me")
        vault.keepDormant("other", AccountTokens("jwt-other", "sess-other"))
        val tokens = BackedUpTokenStore(vault, backup, shelf, SessionBackupConsent { !locks.holdsCodes })
        val accounts = InMemorySavedAccountsStore()
        listOf("me", "other").forEach {
            accounts.upsert(SavedAccount(id = it, username = it, displayName = it, avatarUrl = null, lastActiveAtMillis = 1L, keepsSession = true))
        }

        KeptAccountsBackupInitializer(KeptAccountsBackup(shelf, tokens, accounts, backup, locks), accounts, locks, tokens).initialize()

        withTimeout(TIMEOUT_MILLIS) {
            shelf.held.first { it == setOf("me", "other") }
            backup.held.first { it?.userId == "me" }

            locks.setLock("chat", "1234")
            shelf.held.first { it.isEmpty() }
            backup.held.first { it == null }
            assertThat(tokens.isAuthenticated).isTrue()

            locks.removeLock("chat")
            shelf.held.first { it == setOf("me", "other") }
            backup.held.first { it?.userId == "me" }
        }
    }

    private companion object {
        const val TIMEOUT_MILLIS = 10_000L
    }
}
