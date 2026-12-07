package me.meeshy.ui.appearance

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.PowerManager
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * L'état « économie d'énergie » du système, lu UNE fois et écouté par UN récepteur pour tout le processus. [read]
 * interroge le système, [listen] reçoit le rappel à poser une fois pour toutes ; rien n'est lu ni enregistré
 * avant le premier lecteur.
 */
internal class SharedPowerSaver(
    private val read: () -> Boolean,
    private val listen: (onChange: () -> Unit) -> Unit,
) {
    private var flow: MutableStateFlow<Boolean>? = null

    @Synchronized
    fun state(): StateFlow<Boolean> = flow ?: MutableStateFlow(read()).also { created ->
        flow = created
        listen { created.value = read() }
    }

    companion object {
        @Volatile
        private var process: SharedPowerSaver? = null

        fun of(context: Context): SharedPowerSaver = process ?: synchronized(this) {
            process ?: system(context.applicationContext).also { process = it }
        }

        private fun system(app: Context): SharedPowerSaver = SharedPowerSaver(
            read = {
                runCatching { (app.getSystemService(Context.POWER_SERVICE) as PowerManager).isPowerSaveMode }.getOrDefault(false)
            },
            listen = { onChange ->
                val receiver = object : BroadcastReceiver() {
                    override fun onReceive(context: Context, intent: Intent) = onChange()
                }
                runCatching { app.registerReceiver(receiver, IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED)) }
            },
        )
    }
}
