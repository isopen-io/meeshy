package me.meeshy.sdk.motion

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
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import me.meeshy.core.common.DefaultDispatcher
import me.meeshy.sdk.lifecycle.AppLifecycleHook
import me.meeshy.sdk.session.SessionRepository
import timber.log.Timber

/**
 * Le moteur du mode de déplacement (#18742), sur l'appareil : connecté ET partage global allumé, la source écoute et chaque
 * changement confirmé part ; le mode tenu se rappelle avant son expiration. Partage coupé ou déconnexion : la source
 * s'arrête (« coupé = ne lit plus l'activité »). Sans source branchée ([UnavailableMotionActivitySource]), rien ne se passe.
 */
@Singleton
class MotionMonitor @Inject constructor(
    private val source: MotionActivitySource,
    private val reporter: MotionReporting,
    private val settings: MotionSettingsGateway,
    private val session: SessionRepository,
    @DefaultDispatcher dispatcher: CoroutineDispatcher,
) : AppLifecycleHook {

    override val name: String get() = "motion-monitor"

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private var reminder: Job? = null

    override suspend fun onAppCreate() {
        if (!source.available) return
        scope.launch {
            session.currentUser.map { it?.id }.distinctUntilChanged().collect { id -> if (id != null) settings.loadSharing() }
        }
        scope.launch {
            combine(session.currentUser.map { it?.id != null }, settings.sharingEnabled) { signedIn, sharing -> signedIn && sharing == true }
                .distinctUntilChanged()
                .collect { listening -> if (listening) listen() else silence() }
        }
        scope.launch { source.readings.collect { reading -> report { reporter.report(reading) } } }
    }

    private fun listen() {
        source.start()
        report { reporter.report(source.current()) }
    }

    private fun silence() {
        source.stop()
        synchronized(this) { reminder?.cancel() }
    }

    private fun report(send: suspend () -> Boolean) {
        scope.launch {
            runCatching { send() }.onFailure { Timber.w(it, "Motion report failed") }
            scheduleReminder()
        }
    }

    @Synchronized
    private fun scheduleReminder() {
        reminder?.cancel()
        val due = reporter.nextReminderAt() ?: return
        reminder = scope.launch {
            delay((due - System.currentTimeMillis()).coerceAtLeast(MIN_REMINDER_DELAY_MS))
            report { reporter.report(source.current()) }
        }
    }

    private companion object {
        /** Un rappel dû mais retenu (réseau, aucune lecture) ne repart pas en boucle : au plus une fois la minute. */
        const val MIN_REMINDER_DELAY_MS = 60_000L
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface MotionMonitorModule {
    @Binds
    @IntoSet
    fun hook(impl: MotionMonitor): AppLifecycleHook
}
