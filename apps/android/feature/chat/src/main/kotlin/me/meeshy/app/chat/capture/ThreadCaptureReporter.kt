package me.meeshy.app.chat.capture

import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import me.meeshy.core.common.MainDispatcher
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.capture.ContentCaptureDeclaring
import me.meeshy.sdk.model.ContentCaptureReport
import me.meeshy.sdk.model.analytics.capture.CaptureSight
import me.meeshy.sdk.model.analytics.capture.ContentCaptureTracker

/** Un écran qui montre des messages ; il n'est lu qu'à l'instant d'une capture, et une fois par seconde pendant un enregistrement. */
fun interface ThreadCaptureSource {
    fun sight(): CaptureSight
}

/**
 * **La capture d'un fil se déclare** (#9617, #26335) — miroir de `ContentCaptureReporter` (iOS). Un seul par processus : un
 * enregistrement garde SON identifiant d'une conversation à l'autre, et la passerelle ne le compte ainsi qu'une fois par fil.
 * La déclaration est durable ([ContentCaptureDeclaring]). L'écoute commence au premier fil ouvert.
 */
@Singleton
class ThreadCaptureReporter internal constructor(
    private val signals: ThreadCaptureSignals,
    private val declarer: ContentCaptureDeclaring,
    private val clock: CacheClock,
    private val scope: CoroutineScope,
) {
    @Inject
    constructor(
        signals: ThreadCaptureSignals,
        declarer: ContentCaptureDeclaring,
        clock: CacheClock,
        @MainDispatcher dispatcher: CoroutineDispatcher,
    ) : this(signals, declarer, clock, CoroutineScope(SupervisorJob() + dispatcher))

    private val sources = CopyOnWriteArraySet<ThreadCaptureSource>()
    private val tracker = ContentCaptureTracker()
    private val listening = AtomicBoolean()

    fun register(source: ThreadCaptureSource) {
        sources += source
        if (!listening.compareAndSet(false, true)) return
        scope.launch { signals.screenshots.collect { screenshotTaken() } }
        scope.launch { signals.recording.collectLatest(::follow) }
    }

    fun unregister(source: ThreadCaptureSource) {
        sources -= source
    }

    private fun screenshotTaken() {
        val seen = sight()
        declarer.declare(tracker.screenshot(seen.candidates, ContentCaptureReport.newCaptureId(), seen.threads))
    }

    private suspend fun follow(phase: ScreenRecordingPhase) {
        when (phase) {
            ScreenRecordingPhase.RECORDING -> {
                val seen = sight()
                declarer.declare(tracker.recordingStarted(seen.candidates, ContentCaptureReport.newCaptureId(), clock.nowMillis(), seen.threads))
                beat()
            }
            ScreenRecordingPhase.SUSPENDED -> Unit
            ScreenRecordingPhase.IDLE -> declarer.declare(tracker.recordingEnded(emptyList(), clock.nowMillis()))
        }
    }

    /** Ce qui PARAÎT pendant l'enregistrement se déclare sous le même identifiant. */
    private suspend fun beat() {
        while (true) {
            delay(BEAT_MS)
            val seen = sight()
            declarer.declare(tracker.note(seen.candidates, clock.nowMillis(), threads = seen.threads))
        }
    }

    private fun sight(): CaptureSight = sources.fold(CaptureSight.NONE) { seen, source -> seen + source.sight() }

    internal companion object {
        const val BEAT_MS = 1_000L
    }
}
