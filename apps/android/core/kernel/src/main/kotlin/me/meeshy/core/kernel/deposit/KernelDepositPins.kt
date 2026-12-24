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
     * rien. [isCurrent] dit si [account] est encore celui de l'app : sinon aucun état relu ne touche à son épingle.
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

    private class AccountPins(private val store: SecureStore, private val account: String) : KernelDepositPinStore {
        private var pin = store.get(KEY, account)
            ?.let { stored -> runCatching { json.decodeFromString<KernelDepositPin>(stored) }.getOrNull() }
            ?: KernelDepositPin()
        private var forgotten = false

        @Synchronized
        override fun read(): KernelDepositPin = pin

        @Synchronized
        override fun update(change: (KernelDepositPin) -> KernelDepositPin) {
            val next = change(pin)
            if (forgotten || next == pin) return
            pin = next
            if (!store.put(KEY, json.encodeToString(next), account)) store.remove(KEY, account)
        }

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
