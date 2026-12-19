package me.meeshy.sdk.model.composer.capture

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class CaptureVideoLimitTest {
    private fun run(start: CaptureSessionState, vararg events: CaptureEvent): CaptureStep {
        var step = CaptureStep(start)
        val all = mutableListOf<CaptureEffect>()
        events.forEach { step = CaptureSessionReducer.reduce(step.state, it); all += step.effects }
        return CaptureStep(step.state, all)
    }

    private val capped = CaptureSessionState(armedAtMs = 0, maxVideoSec = 300.0)

    @Test
    fun `au plafond la prise filmee s'arrete seule et reste a valider, meme verrouillee`() {
        val step = run(
            capped,
            CaptureEvent.HoldBegan, CaptureEvent.RecordingStarted("video-1"), CaptureEvent.HoldDragged(70f), CaptureEvent.HoldReleased,
            CaptureEvent.LimitReached,
        )

        assertThat(step.effects).contains(CaptureEffect.StopRecording)
        assertThat(step.effects).contains(CaptureEffect.Haptic(CaptureHaptic.WARNING))
        assertThat(step.state.locked).isFalse()
        assertThat(step.state.holding).isFalse()
    }

    @Test
    fun `le plafond n'arrete rien hors d'une prise`() {
        val step = run(capped, CaptureEvent.LimitReached)

        assertThat(step.effects).isEmpty()
        assertThat(step.state).isEqualTo(capped)
    }

    @Test
    fun `une prise pleine ne se rallonge pas d'un segment`() {
        val full = capped.copy(segments = listOf(CaptureSegment("video-1", "/v1.mp4", 300.0)))

        val step = run(full, CaptureEvent.HoldBegan)

        assertThat(step.effects.filterIsInstance<CaptureEffect.StartRecording>()).isEmpty()
        assertThat(step.effects).contains(CaptureEffect.Haptic(CaptureHaptic.WARNING))
        assertThat(step.state.holding).isFalse()
    }

    @Test
    fun `sans plafond, la camera d'une story filme comme avant`() {
        val long = CaptureSessionState(armedAtMs = 0, takeCounter = 1, segments = listOf(CaptureSegment("video-1", "/v1.mp4", 900.0)))

        val step = run(long, CaptureEvent.HoldBegan)

        assertThat(step.effects).contains(CaptureEffect.StartRecording("video-2"))
    }
}
