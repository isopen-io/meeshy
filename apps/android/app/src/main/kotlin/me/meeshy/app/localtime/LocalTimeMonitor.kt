package me.meeshy.app.localtime

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import androidx.core.content.ContextCompat
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import me.meeshy.core.common.DefaultDispatcher
import me.meeshy.sdk.lifecycle.AppLifecycleHook
import me.meeshy.sdk.localtime.LocalTimeReporting
import me.meeshy.sdk.session.SessionRepository
import timber.log.Timber

/**
 * Le moteur des rapports de fuseau (#18739) : à chaque session authentifiée (connexion, reprise d'une session rangée),
 * au retour au premier plan, et à chaque `Intent.ACTION_TIMEZONE_CHANGED` — un récepteur enregistré DYNAMIQUEMENT pour
 * la vie du processus (aucune entrée de manifeste : rien ne réveille l'app pour ça). Le fuseau lu est
 * `ZoneId.systemDefault().id` ; le rapporteur ne laisse partir que les CHANGEMENTS.
 */
@Singleton
class LocalTimeMonitor @Inject constructor(
    @ApplicationContext private val context: Context,
    private val reporter: LocalTimeReporting,
    private val session: SessionRepository,
    @DefaultDispatcher dispatcher: CoroutineDispatcher,
) : AppLifecycleHook {

    override val name: String get() = "local-time-monitor"

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val registered = AtomicBoolean(false)

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == Intent.ACTION_TIMEZONE_CHANGED) report()
        }
    }

    override suspend fun onAppCreate() {
        if (registered.compareAndSet(false, true)) {
            ContextCompat.registerReceiver(
                context,
                receiver,
                IntentFilter(Intent.ACTION_TIMEZONE_CHANGED),
                ContextCompat.RECEIVER_NOT_EXPORTED,
            )
        }
        scope.launch {
            session.currentUser.map { it?.id }.distinctUntilChanged().filterNotNull().collect { report() }
        }
    }

    override suspend fun onForeground() {
        report()
    }

    private fun report() {
        scope.launch {
            runCatching { reporter.report() }.onFailure { Timber.w(it, "Time zone report failed") }
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface LocalTimeMonitorModule {
    @Binds
    @IntoSet
    fun hook(impl: LocalTimeMonitor): AppLifecycleHook
}
