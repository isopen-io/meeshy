package me.meeshy.app.capture

import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.transformLatest
import me.meeshy.app.calls.AppScreenshotSignals
import me.meeshy.app.calls.ScreenRecordingDetector
import me.meeshy.app.chat.capture.ScreenRecordingPhase
import me.meeshy.app.chat.capture.ThreadCaptureSignals

/**
 * Les captures de l'appareil données au fil (#26335) : celles que l'activité relève déjà pour l'appel en cours, et
 * l'enregistrement d'écran. « Meeshy n'est plus filmée » ne dit pas que l'enregistrement est fini : quitter l'application un
 * instant ou tourner l'écran ne doit pas faire deux gestes d'un seul. Il finit quand Meeshy, au premier plan, n'est toujours
 * plus filmée au bout de [SETTLE_MS].
 */
internal class AppThreadCaptureSignals(
    override val screenshots: Flow<Unit>,
    filmed: Flow<Boolean>,
    foreground: Flow<Boolean>,
) : ThreadCaptureSignals {

    @OptIn(ExperimentalCoroutinesApi::class)
    override val recording: Flow<ScreenRecordingPhase> =
        combine(filmed, foreground.distinctUntilChanged(), ::Pair)
            .transformLatest { (isFilmed, isForeground) ->
                if (isFilmed) {
                    emit(ScreenRecordingPhase.RECORDING)
                    return@transformLatest
                }
                emit(ScreenRecordingPhase.SUSPENDED)
                if (!isForeground) return@transformLatest
                delay(SETTLE_MS)
                emit(ScreenRecordingPhase.IDLE)
            }
            .distinctUntilChanged()

    companion object {
        const val SETTLE_MS = 2_000L
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal object ThreadCaptureSignalsModule {

    @Provides
    @Singleton
    fun signals(screenshots: AppScreenshotSignals, recorder: ScreenRecordingDetector): ThreadCaptureSignals =
        AppThreadCaptureSignals(
            screenshots = screenshots.captures,
            filmed = recorder.states,
            foreground = ProcessLifecycleOwner.get().lifecycle.currentStateFlow.map { it.isAtLeast(Lifecycle.State.STARTED) },
        )
}
