package me.meeshy.app.sleep

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.PowerManager
import androidx.core.content.ContextCompat
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.time.ZoneId
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import me.meeshy.core.common.DefaultDispatcher
import me.meeshy.sdk.lifecycle.AppLifecycleHook
import me.meeshy.sdk.model.sleep.DeviceSignal
import me.meeshy.sdk.model.sleep.DeviceSignalKind
import me.meeshy.sdk.model.sleep.SleepInference
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.sleep.SleepReporting
import me.meeshy.sdk.sleep.SleepSettingsGateway
import timber.log.Timber

/**
 * Le moteur de la DÉDUCTION du sommeil (#18740), sur l'appareil et lui seul. Quatre signaux système, par un récepteur
 * enregistré DYNAMIQUEMENT pour la vie du processus (aucune entrée de manifeste) : `ACTION_POWER_CONNECTED`,
 * `ACTION_POWER_DISCONNECTED`, `ACTION_SCREEN_OFF`, `ACTION_USER_PRESENT` ; plus l'app au premier plan (une activité).
 * Le registre et la déduction sont dans le rapporteur ([SleepReporting]) ; rien ne part sans l'accord global.
 *
 * Limite assumée : Android ne réveille pas un processus pour ces signaux. Quand le processus revit (la tâche périodique
 * de la batterie, un push, l'ouverture), la charge et l'écran sont relus À L'INSTANT et datés de cet instant — un
 * sommeil se déduit alors plus tard que son début réel, jamais plus tôt.
 */
@Singleton
class SleepMonitor @Inject constructor(
    @ApplicationContext private val context: Context,
    private val reporter: SleepReporting,
    private val settings: SleepSettingsGateway,
    private val session: SessionRepository,
    @DefaultDispatcher dispatcher: CoroutineDispatcher,
) : AppLifecycleHook {

    override val name: String get() = "sleep-monitor"

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val registered = AtomicBoolean(false)
    private var recheck: Job? = null

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val kind = when (intent?.action) {
                Intent.ACTION_POWER_CONNECTED -> DeviceSignalKind.POWER_CONNECTED
                Intent.ACTION_POWER_DISCONNECTED -> DeviceSignalKind.POWER_DISCONNECTED
                Intent.ACTION_SCREEN_OFF -> DeviceSignalKind.SCREEN_OFF
                Intent.ACTION_USER_PRESENT -> DeviceSignalKind.USER_ACTIVE
                else -> null
            } ?: return
            record(kind)
        }
    }

    override suspend fun onAppCreate() {
        if (registered.compareAndSet(false, true)) {
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_POWER_CONNECTED)
                addAction(Intent.ACTION_POWER_DISCONNECTED)
                addAction(Intent.ACTION_SCREEN_OFF)
                addAction(Intent.ACTION_USER_PRESENT)
            }
            ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        }
        scope.launch {
            syncPower()
            if (!isInteractive()) record(DeviceSignalKind.SCREEN_OFF)
        }
        scope.launch { session.currentUser.map { it?.id }.distinctUntilChanged().filterNotNull().collect { report() } }
        scope.launch { settings.consent.map { it?.isCurrent == true }.distinctUntilChanged().filter { it }.collect { report() } }
    }

    override suspend fun onForeground() {
        scope.launch {
            syncPower()
            reporter.record(DeviceSignal(DeviceSignalKind.USER_ACTIVE, System.currentTimeMillis()))
        }
    }

    /** Un signal entre au registre ; après une inactivité, on relit quand le repos peut compter (30 min, ou 21 h). */
    private fun record(kind: DeviceSignalKind) {
        scope.launch {
            runCatching { reporter.record(DeviceSignal(kind, System.currentTimeMillis())) }.onFailure { Timber.w(it, "Sleep signal failed") }
        }
        if (kind == DeviceSignalKind.SCREEN_OFF || kind == DeviceSignalKind.POWER_CONNECTED) scheduleRecheck()
    }

    @Synchronized
    private fun scheduleRecheck() {
        recheck?.cancel()
        recheck = scope.launch {
            val now = System.currentTimeMillis()
            delay(SleepInference.decisionAt(now, ZoneId.systemDefault()) - now + RECHECK_SLACK_MS)
            report()
        }
    }

    private fun report() {
        scope.launch { runCatching { reporter.report() }.onFailure { Timber.w(it, "Sleep report failed") } }
    }

    private suspend fun syncPower() {
        val plugged = pluggedNow() ?: return
        runCatching { reporter.syncPower(plugged) }.onFailure { Timber.w(it, "Sleep power sync failed") }
    }

    /** La charge lue À L'INSTANT par l'intention collante de la batterie (aucune permission). */
    private fun pluggedNow(): Boolean? = runCatching {
        val sticky = ContextCompat.registerReceiver(
            context,
            null,
            IntentFilter(Intent.ACTION_BATTERY_CHANGED),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        ) ?: return null
        sticky.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0
    }.getOrNull()

    private fun isInteractive(): Boolean =
        (context.getSystemService(Context.POWER_SERVICE) as? PowerManager)?.isInteractive ?: true

    private companion object {
        const val RECHECK_SLACK_MS = 60_000L
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface SleepMonitorModule {
    @Binds
    @IntoSet
    fun hook(impl: SleepMonitor): AppLifecycleHook
}
