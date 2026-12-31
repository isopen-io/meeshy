package me.meeshy.sdk.lock

import me.meeshy.sdk.model.security.SecureRead
import me.meeshy.sdk.model.security.SecureStore
import me.meeshy.sdk.model.security.VaultCondition

/**
 * Le coffre des verrous tel que [account] le voit : ses codes à lui, et ce qui reste des codes communs d'avant #20764 tant
 * qu'il n'en a pas reçu sa copie. Les codes d'un autre compte n'existent pas ici.
 *
 * Le commun se lit AVANT le sien : partagé entre les deux lectures, un code se lit deux fois, jamais zéro.
 */
internal class AccountLockVault(
    private val store: SecureStore,
    private val account: String,
    private val shared: SharedLockCodes,
) : SecureStore {

    override fun get(key: String, account: String?): String? {
        val common = shared.read(key, this.account)
        store.get(key, this.account)?.let { return it }
        return (common as? SecureRead.Present)?.value?.takeIf { own(key) == SecureRead.Absent }
    }

    override fun read(key: String, account: String?): SecureRead {
        val common = shared.read(key, this.account)
        return own(key).takeUnless { it == SecureRead.Absent } ?: common
    }

    override fun readableKeys(account: String?): Set<String>? {
        val common = shared.keysFor(this.account) ?: return null
        val own = store.readableKeys(this.account)
            ?: (if (inheritsAcknowledgement()) store.readableKeys(this.account) else null)
            ?: return null
        return common + own
    }

    override fun keys(account: String?): Set<String> = readableKeys().orEmpty()

    override fun condition(account: String?): VaultCondition {
        inheritsAcknowledgement()
        return store.condition(this.account)
    }

    override fun acknowledgeRecovery(account: String?) {
        if (store.condition() == VaultCondition.DOUBTFUL) store.acknowledgeRecovery(null)
        store.acknowledgeRecovery(this.account)
    }

    override fun put(key: String, value: String, account: String?): Boolean =
        shared.writing { store.put(key, value, this.account) }

    /** Encore commune à d'autres comptes que l'appareil n'a pas pu servir, elle ne part pas : ils la perdraient. */
    override fun remove(key: String, account: String?) = shared.writing {
        if (shared.settle(key, this.account)) store.remove(key, this.account)
    }

    override fun clearAccount(account: String) {
        if (account == this.account) clearAll()
    }

    override fun clearAll() = keys().forEach { remove(it) }

    private fun own(key: String): SecureRead {
        val read = store.read(key, account)
        return if (read == SecureRead.Unreadable && inheritsAcknowledgement()) store.read(key, account) else read
    }

    /** Une perte que l'appareil entier avait reconnue avant #20764 vaut pour chaque compte : elle ne se redit pas. */
    private fun inheritsAcknowledgement(): Boolean {
        if (store.condition(account) != VaultCondition.LOST || store.condition() != VaultCondition.READABLE) return false
        store.acknowledgeRecovery(account)
        return true
    }
}
