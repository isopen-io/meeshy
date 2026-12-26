package me.meeshy.core.kernel.deposit

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.security.SecureStore

/**
 * L'épingle de chaque compte, dans le coffre de secrets de l'appareil (#25158, § 3) : choisi pour l'INTÉGRITÉ, l'épingle
 * n'est pas un secret. Une instance pour toute l'app : deux coffres d'un même compte partagent la même épingle.
 */
public class KernelDepositPins(private val store: SecureStore) {
    private val accounts = HashMap<String, AccountPins>()

    /**
     * Le coffre de l'appareil n'est lu qu'à la première demande d'un compte ; ensuite tout se lit en mémoire. Un invité ne garde
     * rien. [isCurrent] dit si [account] est encore celui de l'app : sinon, aucun état relu ne vaut pour lui.
     */
    public fun of(account: String?, isCurrent: () -> Boolean = { true }): KernelDepositPinStore {
        val owner = account?.takeIf { it.isNotBlank() } ?: return KernelVolatileDepositPins()
        val pins = synchronized(accounts) { accounts.getOrPut(owner) { AccountPins(store, owner) } }
        return object : KernelDepositPinStore by pins {
            override val isCurrent: Boolean get() = isCurrent()
        }
    }

    /** Le compte quitte l'appareil : ses clés épinglées ET ce qu'on se rappelait de son réglage partent. */
    public fun forget(account: String) {
        if (account.isBlank()) return
        synchronized(accounts) {
            accounts.remove(account)?.forget()
            store.remove(KEY, account)
        }
    }

    /**
     * [pin] fait foi. Quand l'appareil refuse de l'écrire, ce n'est plus l'ancienne qui vaut, mais une stricte : aucune clé, le
     * code exigé, tous les retraits dus. Elle ne vit alors qu'en mémoire, et chaque lecture retente de l'écrire. L'ancienne quitte
     * l'appareil, pour ne pas revenir au prochain lancement, sauf si un retrait est dû : il ne vit que dans cet enregistrement.
     */
    private class AccountPins(private val store: SecureStore, private val account: String) : KernelDepositPinStore {
        /** Ce que l'appareil tient. */
        private var written = stored()
        private var pin = written
        private var forgotten = false

        @Synchronized
        override fun read(): KernelDepositPin {
            if (!forgotten && pin != written) save(pin)
            return pin
        }

        @Synchronized
        override fun update(change: (KernelDepositPin) -> KernelDepositPin) {
            val next = change(read())
            if (!forgotten && next != pin) save(next)
        }

        private fun save(next: KernelDepositPin) {
            if (store.put(KEY, json.encodeToString(next), account)) {
                written = next
                pin = next
                return
            }
            pin = next.unwritten(held = written)
            if (pin.withdrawals.isEmpty() && written != KernelDepositPin()) {
                store.remove(KEY, account)
                written = stored()
            }
        }

        private fun stored(): KernelDepositPin = store.get(KEY, account)
            ?.let { stored -> runCatching { json.decodeFromString<KernelDepositPin>(stored) }.getOrNull() }
            ?: KernelDepositPin()

        @Synchronized
        fun forget() {
            forgotten = true
            pin = KernelDepositPin()
        }
    }

    private companion object {
        const val KEY = "kernel.deposit.pin.v1"
        val json = Json { ignoreUnknownKeys = true }
    }
}
