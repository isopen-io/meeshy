package me.meeshy.app.chat.capture

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.capture.ContentCaptureDeclaring
import me.meeshy.sdk.model.ContentCaptureKind
import me.meeshy.sdk.model.ContentCaptureReport
import me.meeshy.sdk.model.analytics.capture.CaptureSight
import org.junit.Test

/** #26335 — la capture d'un fil visible se déclare, une fois par geste, sous l'identifiant de ce geste. */
@OptIn(ExperimentalCoroutinesApi::class)
class ThreadCaptureReporterTest {

    private val screenshots = MutableSharedFlow<Unit>()
    private val recording = MutableStateFlow(ScreenRecordingPhase.IDLE)
    private val declared = mutableListOf<ContentCaptureReport>()
    private var shown = CaptureSight(threads = setOf("a"))
    private val screen = ThreadCaptureSource { shown }

    private fun TestScope.reporter() = ThreadCaptureReporter(
        signals = object : ThreadCaptureSignals {
            override val screenshots = this@ThreadCaptureReporterTest.screenshots
            override val recording = this@ThreadCaptureReporterTest.recording
        },
        declarer = ContentCaptureDeclaring { declared += it },
        clock = object : CacheClock {
            override fun nowMillis() = testScheduler.currentTime
        },
        scope = backgroundScope,
    ).also { runCurrent() }

    @Test
    fun `chaque capture d'ecran declare le fil visible sous un identifiant neuf`() = runTest {
        reporter().register(screen)
        runCurrent()

        repeat(2) { screenshots.emit(Unit) }
        runCurrent()

        assertThat(declared.map { it.conversationId }).containsExactly("a", "a")
        assertThat(declared.all { it.threadVisible && it.kind == ContentCaptureKind.SCREENSHOT }).isTrue()
        assertThat(declared.map { it.captureId }.distinct()).hasSize(2)
    }

    @Test
    fun `un ecran sans message et un fil quitte ne declarent rien`() = runTest {
        val reporter = reporter()
        reporter.register(screen)
        runCurrent()

        shown = CaptureSight.NONE
        screenshots.emit(Unit)
        shown = CaptureSight(threads = setOf("a"))
        reporter.unregister(screen)
        screenshots.emit(Unit)
        runCurrent()

        assertThat(declared).isEmpty()
    }

    @Test
    fun `un enregistrement garde son identifiant d'une conversation a l'autre et d'une absence a l'autre`() = runTest {
        reporter().register(screen)
        recording.value = ScreenRecordingPhase.RECORDING
        runCurrent()

        shown = CaptureSight(threads = setOf("b"))
        advanceTimeBy(ThreadCaptureReporter.BEAT_MS + 1)
        recording.value = ScreenRecordingPhase.SUSPENDED
        advanceTimeBy(60_000)
        shown = CaptureSight(threads = setOf("a"))
        recording.value = ScreenRecordingPhase.RECORDING
        advanceTimeBy(60_000)

        assertThat(declared.map { it.conversationId }).containsExactly("a", "b").inOrder()
        assertThat(declared.map { it.captureId }.distinct()).hasSize(1)
        assertThat(declared.all { it.kind == ContentCaptureKind.RECORDING }).isTrue()
    }

    @Test
    fun `rien ne se declare quand l'application n'est plus filmee, et l'enregistrement suivant a le sien`() = runTest {
        reporter().register(screen)
        recording.value = ScreenRecordingPhase.RECORDING
        runCurrent()

        recording.value = ScreenRecordingPhase.SUSPENDED
        shown = CaptureSight(threads = setOf("b"))
        advanceTimeBy(60_000)
        recording.value = ScreenRecordingPhase.IDLE
        runCurrent()
        assertThat(declared.map { it.conversationId }).containsExactly("a")

        recording.value = ScreenRecordingPhase.RECORDING
        runCurrent()

        assertThat(declared.map { it.conversationId }).containsExactly("a", "b").inOrder()
        assertThat(declared.map { it.captureId }.distinct()).hasSize(2)
    }
}
