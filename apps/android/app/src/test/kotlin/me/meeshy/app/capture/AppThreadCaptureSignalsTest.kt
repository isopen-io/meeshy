package me.meeshy.app.capture

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.app.chat.capture.ScreenRecordingPhase
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class AppThreadCaptureSignalsTest {

    private val filmed = MutableStateFlow(false)
    private val foreground = MutableStateFlow(true)
    private val signals = AppThreadCaptureSignals(emptyFlow(), filmed, foreground)

    @Test
    fun `quitter l'application puis y revenir ne finit pas l'enregistrement en cours`() = runTest {
        filmed.value = true
        signals.recording.test {
            assertThat(awaitItem()).isEqualTo(ScreenRecordingPhase.RECORDING)

            filmed.value = false
            assertThat(awaitItem()).isEqualTo(ScreenRecordingPhase.SUSPENDED)
            foreground.value = false
            runCurrent()
            advanceTimeBy(60_000)
            expectNoEvents()

            foreground.value = true
            runCurrent()
            filmed.value = true
            assertThat(awaitItem()).isEqualTo(ScreenRecordingPhase.RECORDING)
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `l'enregistrement finit quand Meeshy, au premier plan, n'est toujours plus filmee`() = runTest {
        filmed.value = true
        signals.recording.test {
            assertThat(awaitItem()).isEqualTo(ScreenRecordingPhase.RECORDING)

            filmed.value = false
            assertThat(awaitItem()).isEqualTo(ScreenRecordingPhase.SUSPENDED)
            advanceTimeBy(AppThreadCaptureSignals.SETTLE_MS - 1)
            expectNoEvents()
            advanceTimeBy(2)
            assertThat(awaitItem()).isEqualTo(ScreenRecordingPhase.IDLE)
            cancelAndIgnoreRemainingEvents()
        }
    }

    @Test
    fun `un enregistrement arrete pendant l'absence finit au retour`() = runTest {
        filmed.value = true
        signals.recording.test {
            assertThat(awaitItem()).isEqualTo(ScreenRecordingPhase.RECORDING)
            filmed.value = false
            foreground.value = false
            assertThat(awaitItem()).isEqualTo(ScreenRecordingPhase.SUSPENDED)

            foreground.value = true
            runCurrent()
            advanceTimeBy(AppThreadCaptureSignals.SETTLE_MS + 1)

            assertThat(awaitItem()).isEqualTo(ScreenRecordingPhase.IDLE)
            cancelAndIgnoreRemainingEvents()
        }
    }
}
