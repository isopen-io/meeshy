package me.meeshy.sdk.auth

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.auth.SavedAccount
import me.meeshy.sdk.model.auth.SavedAccounts
import me.meeshy.sdk.model.auth.ServerEnvironment

/**
 * Persistent, observable store of remembered accounts — the Android building block
 * behind iOS `AuthManager`'s Keychain-backed `savedAccounts` (`upsertSavedAccount`/
 * `removeFromSavedAccounts`/`loadSavedAccounts`). Backs the login screen's one-tap
 * account picker; never stores a password or token, only display metadata.
 *
 * The pure membership/ordering logic lives in [SavedAccounts]; this seam owns only
 * durability and always exposes an already-[SavedAccounts.sorted] list — no caller
 * re-sorts. Mirrors [me.meeshy.sdk.chat.StarredMessagesStore].
 */
interface SavedAccountsStore {
    val accounts: StateFlow<List<SavedAccount>>

    /** `false` : la liste gardée était abîmée au lancement, [accounts] ne nomme donc pas tous les comptes. */
    val isReadable: Boolean get() = true

    /** Insert [account], or refresh it in place if its id is already remembered. */
    fun upsert(account: SavedAccount)

    /** Forget the account with [userId] (no-op when it is not remembered). */
    fun remove(userId: String)
}

/** Volatile [SavedAccountsStore] — for tests and previews. */
class InMemorySavedAccountsStore(
    initial: List<SavedAccount> = emptyList(),
) : SavedAccountsStore {
    private val _accounts = MutableStateFlow(SavedAccounts.sorted(initial))
    override val accounts: StateFlow<List<SavedAccount>> = _accounts.asStateFlow()

    override fun upsert(account: SavedAccount) = mutate { SavedAccounts.upsert(it, account) }
    override fun remove(userId: String) = mutate { SavedAccounts.remove(it, userId) }

    private fun mutate(op: (List<SavedAccount>) -> List<SavedAccount>) {
        val next = SavedAccounts.sorted(op(_accounts.value))
        if (next != _accounts.value) _accounts.value = next
    }
}

/**
 * [SavedAccountsStore] backed by SharedPreferences (mirrors iOS's persisted store —
 * Keychain, here plain SharedPreferences since only non-sensitive display metadata is
 * kept). The list is JSON-encoded under a single key, always stored already-sorted; a
 * corrupt/legacy blob decodes to an empty list instead of crashing.
 */
class SharedPrefsSavedAccountsStore(
    context: Context,
    private val json: Json,
    fallbackOrigin: () -> String = { ServerEnvironment.PRODUCTION.origin },
) : SavedAccountsStore {

    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE)

    final override var isReadable: Boolean = true
        private set

    private val _accounts = MutableStateFlow(load(fallbackOrigin))
    override val accounts: StateFlow<List<SavedAccount>> = _accounts.asStateFlow()

    override fun upsert(account: SavedAccount) = mutate { SavedAccounts.upsert(it, account) }
    override fun remove(userId: String) = mutate { SavedAccounts.remove(it, userId) }

    private fun mutate(op: (List<SavedAccount>) -> List<SavedAccount>) {
        val next = SavedAccounts.sorted(op(_accounts.value))
        if (next == _accounts.value) return
        prefs.edit().putString(KEY_ITEMS, json.encodeToString(SERIALIZER, next)).apply()
        _accounts.value = next
    }

    /**
     * #21245 — un compte enregistré avant que les comptes ne retiennent leur environnement reçoit celui de l'appareil,
     * et la liste est réécrite une fois : un changement d'environnement plus tard ne le déplacera pas.
     */
    private fun load(fallbackOrigin: () -> String): List<SavedAccount> {
        val decoded = decode(prefs.getString(KEY_ITEMS, null))
        if (prefs.getBoolean(KEY_ORIGINS_MIGRATED, false)) return SavedAccounts.sorted(decoded)
        // Une fois pour toutes : un compte resté d'origine inconnue (repli hors première partie) ne reçoit pas plus
        // tard l'environnement du moment, qui ne serait pas davantage le sien.
        val migrated = SavedAccounts.sorted(SavedAccounts.adoptOrigins(decoded, fallbackOrigin()).accounts)
        prefs.edit()
            .putString(KEY_ITEMS, json.encodeToString(SERIALIZER, migrated))
            .putBoolean(KEY_ORIGINS_MIGRATED, true)
            .apply()
        return migrated
    }

    private fun decode(raw: String?): List<SavedAccount> {
        if (raw == null) return emptyList()
        val decoded = runCatching { json.decodeFromString(SERIALIZER, raw) }.getOrNull()
        isReadable = decoded != null
        return decoded.orEmpty()
    }

    private companion object {
        private const val FILE_NAME = "meeshy_saved_accounts"
        private const val KEY_ITEMS = "items"
        private const val KEY_ORIGINS_MIGRATED = "origins_migrated"
        private val SERIALIZER = ListSerializer(SavedAccount.serializer())
    }
}

/**
 * The row state of every remembered account (current / signed in / signed out),
 * derived from which accounts the token vault holds tokens for — the store keeps
 * display data only, the vault is the truth about sessions.
 */
fun SavedAccountsStore.rowStates(
    vault: me.meeshy.sdk.net.AccountTokenVault,
    activeUserId: String?,
): Map<String, me.meeshy.sdk.model.auth.AccountRowState> {
    val list = accounts.value
    val book = me.meeshy.sdk.model.auth.AccountSessionBook.of(list, activeUserId)
    val withTokens = vault.accountsWithTokens(list.map { it.id })
    return list.associate { it.id to book.rowState(it.id, withTokens) }
}
