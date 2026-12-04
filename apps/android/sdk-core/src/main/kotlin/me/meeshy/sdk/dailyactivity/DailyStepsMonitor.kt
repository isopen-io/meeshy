package me.meeshy.sdk.dailyactivity

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import me.meeshy.core.common.DefaultDispatcher
import me.meeshy.sdk.lifecycle.AppLifecycleHook
import me.meeshy.sdk.model.dailyactivity.DailyStepsReportPolicy
import timber.log.Timber

/**
 * Le moteur de mes pas du jour (#18750), sur l'appareil : AU PREMIER PLAN seulement, une lecture à l'arrivée puis toutes
 * les 15 minutes ; l'accord qui devient courant déclenche une lecture. Au second plan, rien ne se lit. Sans capteur, rien
 * ne se passe. Le rapporteur juge le reste (accord, autorisation, valeur arrondie inchangée).
 */
@Singleton
class DailyStepsMonitor @Inject constructor(
    private val source: StepCounterSource,
    private val reporter: DailyStepsReporting,
    private val settings: DailyActivitySettingsGateway,
    @DefaultDispatcher dispatcher: CoroutineDispatcher,
) : AppLifecycleHook {

    override val name: String get() = "daily-steps-monitor"

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)

    @Volatile
    private var foreground = false
    private var loop: Job? = null

    override suspend fun onAppCreate() {
        if (!source.available) return
        scope.launch {
            settings.consent.map { it?.isCurrent == true }.distinctUntilChanged().filter { it }.collect { report() }
        }
    }

    override suspend fun onForeground() {
        if (!source.available) return
        foreground = true
        synchronized(this) {
            loop?.cancel()
            loop = scope.launch {
                while (isActive) {
                    report()
                    delay(DailyStepsReportPolicy.MIN_INTERVAL_MS)
                }
            }
        }
    }

    override suspend fun onBackground() {
        foreground = false
        synchronized(this) { loop?.cancel() }
    }

    private suspend fun report() {
        runCatching { reporter.report(foreground) }.onFailure { Timber.w(it, "Steps report failed") }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface DailyStepsMonitorModule {
    @Binds
    @IntoSet
    fun hook(impl: DailyStepsMonitor): AppLifecycleHook
}
