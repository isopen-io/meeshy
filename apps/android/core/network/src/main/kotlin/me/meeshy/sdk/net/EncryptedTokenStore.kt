package me.meeshy.sdk.net

import me.meeshy.sdk.model.AuthStorageKeys
import me.meeshy.sdk.model.security.SecureStore

/**
 * [TokenStore] on the secure vault. Tokens of the active account live under
 * `<userId>.jwt` / `<userId>.session_token`; `user_id` (the active-account
 * pointer) stays bare. Tokens written before the user id is known — the login
 * flow stores them first — sit in bare slots and are adopted into the account's
 * namespace as soon as [userId] is set (and once per process for an install that
 * predates namespacing), the bare original always being removed.
 *
 * [profileStore] est le coffre où vit le profil du compte (`meeshy_user_<id>`, un AUTRE fichier que celui des jetons) :
 * quel que soit l'appelant de [clear] — déconnexion, refus 401, session révoquée — le profil du compte actif part avec
 * ses jetons, sans dépendre d'un écouteur de l'interface (#14840).
 *
 * Reads are lazy: nothing opens the Keystore before the first token access.
 */
class EncryptedTokenStore(
    private val store: SecureStore,
    private val profileStore: SecureStore? = null,
    private val nowMillis: () -> Long = System::currentTimeMillis,
) : TokenStore {

    private val vault = EncryptedAccountTokenVault(store)

    private val adoption = lazy {
        store.get(KEY_USER_ID)?.let { vault.adoptLegacyTokens(it) }
        true
    }

    override var jwt: String?
        get() = read(EncryptedAccountTokenVault.KEY_JWT)
        set(value) = write(EncryptedAccountTokenVault.KEY_JWT, value)

    override var sessionToken: String?
        get() = read(EncryptedAccountTokenVault.KEY_SESSION)
        set(value) = write(EncryptedAccountTokenVault.KEY_SESSION, value)

    override var userId: String?
        get() = store.get(KEY_USER_ID)
        set(value) {
            if (value == null) {
                store.remove(KEY_USER_ID)
                return
            }
            store.put(KEY_USER_ID, value)
            vault.adoptLegacyTokens(value)
        }

    override val tokenDateMillis: Long?
        get() = read(EncryptedAccountTokenVault.KEY_TOKEN_DATE)?.toLongOrNull()

    override val isAuthenticated: Boolean get() = jwt != null || sessionToken != null

    override fun accountsWithTokens(candidates: Collection<String>): Set<String> = vault.accountsWithTokens(candidates)

    override fun tokensOf(userId: String): AccountTokens? {
        adoption.value
        return vault.tokens(userId)
    }

    override fun keepDormant(userId: String, tokens: AccountTokens) {
        if (userId == store.get(KEY_USER_ID) || tokens.isEmpty) return
        vault.save(userId, tokens)
    }

    /** #21245 — le compte actif s'endort : seul le pointeur part, ses jetons restent dans son espace. */
    override fun detach() {
        adoption.value
        EncryptedAccountTokenVault.TOKEN_KEYS.forEach { store.remove(it) }
        store.remove(KEY_USER_ID)
    }

    override fun activate(userId: String): Boolean {
        adoption.value
        if (vault.tokens(userId) == null) return false
        EncryptedAccountTokenVault.TOKEN_KEYS.forEach { store.remove(it) }
        store.put(KEY_USER_ID, userId)
        return true
    }

    override fun forgetDormant(userId: String) {
        if (userId == store.get(KEY_USER_ID)) return
        vault.remove(userId)
    }

    /** Signs the active account out: its tokens and the active pointer go; dormant accounts stay. */
    override fun clear() {
        store.get(KEY_USER_ID)?.let {
            vault.remove(it)
            profileStore?.remove(AuthStorageKeys.user(it), it)
        }
        EncryptedAccountTokenVault.TOKEN_KEYS.forEach { store.remove(it) }
        store.remove(KEY_USER_ID)
    }

    private fun read(key: String): String? {
        adoption.value
        return store.get(key, store.get(KEY_USER_ID)) ?: store.get(key)
    }

    private fun write(key: String, value: String?) {
        adoption.value
        val account = store.get(KEY_USER_ID)
        if (value == null) {
            store.remove(key, account)
            store.remove(key)
        } else {
            store.put(key, value, account)
            store.put(EncryptedAccountTokenVault.KEY_TOKEN_DATE, nowMillis().toString(), account)
            if (key == EncryptedAccountTokenVault.KEY_JWT) store.remove(VisitorReaderKey.STORAGE_KEY)
        }
    }

    private companion object {
        private const val KEY_USER_ID = "user_id"
    }
}
