package me.meeshy.sdk.net

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * « Ce serveur sert le Kernel », retenu par ORIGINE d'un lancement à l'autre (#23919, part Kernel de
 * `GatewayCapabilityMemory` d'iOS) : un autre serveur n'en hérite pas. Rien du coffre n'y est, seulement l'adresse du
 * serveur. Une absence ne se retient pas : elle se redemande à chaque visite.
 */
interface ServedKernelMemory {
    /** Suivi en direct : un Kernel que le serveur ne sert plus rend aussitôt les chats qu'il rangeait (#26785). */
    val served: StateFlow<Boolean>

    fun isServed(): Boolean = served.value

    fun learn(served: Boolean)
}

/** Volatile, pour les témoins. */
class InMemoryServedKernelMemory(initial: Boolean = false) : ServedKernelMemory {
    private val state = MutableStateFlow(initial)
    override val served: StateFlow<Boolean> = state.asStateFlow()

    override fun learn(served: Boolean) {
        state.value = served
    }
}

class SharedPrefsServedKernelMemory(context: Context, private val origin: String) : ServedKernelMemory {

    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE)

    private val state by lazy { MutableStateFlow(prefs.getBoolean(origin, false)) }
    override val served: StateFlow<Boolean> get() = state

    override fun learn(served: Boolean) {
        if (served == isServed()) return
        state.value = served
        val edit = prefs.edit()
        if (served) edit.putBoolean(origin, true) else edit.remove(origin)
        edit.apply()
    }

    private companion object {
        private const val FILE_NAME = "meeshy_served_kernel_origins"
    }
}
