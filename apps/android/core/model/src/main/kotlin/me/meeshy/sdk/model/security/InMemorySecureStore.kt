package me.meeshy.sdk.model.security

/** Volatile [SecureStore] — the test double and preview vault. Thread-safe. */
class InMemorySecureStore(
    private val failWrites: Boolean = false,
    /** Entrées abîmées : illisibles tant qu'on ne les retire pas. */
    unreadableKeys: Set<String> = emptySet(),
    /** Un coffre perdu puis recréé vide ([VaultCondition.LOST]) : illisible en entier jusqu'à [acknowledgeRecovery]. */
    allUnreadable: Boolean = false,
    /** Une entrée abîmée suffit : le coffre se lit clé par clé, mais ne s'énumère plus. */
    private val unlistable: Boolean = false,
) : SecureStore {

    private val unreadableAccounts = if (allUnreadable) mutableSetOf<String?>(ALL) else mutableSetOf()

    private val damaged = unreadableKeys.toMutableSet()
    private val raw = LinkedHashMap<String, String>()
    private val lock = Any()

    override fun get(key: String, account: String?): String? =
        synchronized(lock) { raw[SecureKeyNamespace.compose(account, key)] }

    override fun read(key: String, account: String?): SecureRead = synchronized(lock) {
        val composed = SecureKeyNamespace.compose(account, key)
        when {
            composed in damaged -> SecureRead.Unreadable
            ALL in unreadableAccounts && account !in unreadableAccounts -> SecureRead.Unreadable
            else -> raw[composed]?.let(SecureRead::Present) ?: SecureRead.Absent
        }
    }

    override fun acknowledgeRecovery(account: String?) {
        synchronized(lock) { unreadableAccounts.add(account) }
    }

    override fun condition(account: String?): VaultCondition = synchronized(lock) {
        if (ALL in unreadableAccounts && account !in unreadableAccounts) VaultCondition.LOST else VaultCondition.READABLE
    }

    override fun put(key: String, value: String, account: String?): Boolean {
        if (failWrites) return false
        synchronized(lock) { raw[SecureKeyNamespace.compose(account, key)] = value }
        return true
    }

    override fun remove(key: String, account: String?) {
        val composed = SecureKeyNamespace.compose(account, key)
        synchronized(lock) {
            damaged.remove(composed)
            raw.remove(composed)
        }
    }

    override fun keys(account: String?): Set<String> = synchronized(lock) {
        if (unlistable) emptySet() else raw.keys.mapNotNull { SecureKeyNamespace.bareKey(it, account) }.toSet()
    }

    override fun readableKeys(account: String?): Set<String>? = synchronized(lock) {
        val hidden = ALL in unreadableAccounts && account !in unreadableAccounts
        if (unlistable || hidden) null else keys(account)
    }

    override fun accounts(): Set<String>? = synchronized(lock) {
        if (unlistable) null else raw.keys.mapNotNullTo(mutableSetOf(), SecureKeyNamespace::owner)
    }

    override fun clearAccount(account: String) {
        val owner = SecureKeyNamespace.normalize(account) ?: return
        synchronized(lock) { raw.keys.removeAll { SecureKeyNamespace.belongsTo(it, owner) } }
    }

    override fun clearAll() {
        synchronized(lock) {
            damaged.clear()
            raw.clear()
        }
    }

    private companion object {
        const val ALL = "*"
    }
}
