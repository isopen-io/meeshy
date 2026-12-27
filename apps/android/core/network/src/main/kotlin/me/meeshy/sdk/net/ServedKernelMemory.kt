package me.meeshy.sdk.net

import android.content.Context
import android.content.SharedPreferences

/**
 * « Ce serveur sert le Kernel », retenu par ORIGINE d'un lancement à l'autre (#23919, part Kernel de
 * `GatewayCapabilityMemory` d'iOS) : un autre serveur n'en hérite pas. Rien du coffre n'y est, seulement l'adresse du
 * serveur. Une absence ne se retient pas : elle se redemande à chaque visite.
 */
interface ServedKernelMemory {
    fun isServed(): Boolean

    fun learn(served: Boolean)
}

/** Volatile, pour les témoins. */
class InMemoryServedKernelMemory(initial: Boolean = false) : ServedKernelMemory {
    @Volatile private var served = initial

    override fun isServed(): Boolean = served

    override fun learn(served: Boolean) {
        this.served = served
    }
}

class SharedPrefsServedKernelMemory(context: Context, private val origin: String) : ServedKernelMemory {

    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE)

    override fun isServed(): Boolean = prefs.getBoolean(origin, false)

    override fun learn(served: Boolean) {
        if (served == isServed()) return
        val edit = prefs.edit()
        if (served) edit.putBoolean(origin, true) else edit.remove(origin)
        edit.apply()
    }

    private companion object {
        private const val FILE_NAME = "meeshy_served_kernel_origins"
    }
}
