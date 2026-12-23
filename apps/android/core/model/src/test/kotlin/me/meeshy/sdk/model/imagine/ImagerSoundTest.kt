package me.meeshy.sdk.model.imagine

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.AudioTranscriptCue
import org.junit.Test

class ImagerSoundTest {

    @Test
    fun `a wave that was never read is stable and stays inside the band`() {
        val wave = ImagerWaveform.synthetic("a", 12)
        assertThat(wave).isEqualTo(ImagerWaveform.synthetic("a", 12))
        assertThat(wave).isNotEqualTo(ImagerWaveform.synthetic("b", 12))
        assertThat(wave.all { it in 0.18..1.0 }).isTrue()
    }

    @Test
    fun `a wave is brought to the wanted number of bars by averaging`() {
        assertThat(ImagerWaveform.resample(listOf(0.0, 1.0, 0.5, 0.5), 2)).containsExactly(0.5, 0.5).inOrder()
        assertThat(ImagerWaveform.resample(emptyList(), 4)).isEmpty()
    }

    @Test
    fun `an untimed transcript spreads over the sound in proportion to its phrases`() {
        val transcript = checkNotNull(ImagerTranscript.of("Oui. Je viens demain matin."))
        assertThat(transcript.cues.map { it.text }).containsExactly("Oui.", "Je viens demain matin.").inOrder()
        val timed = transcript.timed(26.0)
        assertThat(timed.first().start).isEqualTo(0.0)
        assertThat(timed.first().end).isEqualTo(timed.last().start)
        assertThat(timed.last().end).isEqualTo(26.0)
        assertThat(timed.first().end).isWithin(1e-9).of(4.0)
    }

    @Test
    fun `only the phrases heard in the clip are kept, those astride its edges included`() {
        val cues = listOf(AudioTranscriptCue(0, "Un.", 0.0, 2.0), AudioTranscriptCue(1, "Deux.", 2.0, 4.0), AudioTranscriptCue(2, "Trois.", 4.0, null))
        val transcript = checkNotNull(ImagerTranscript.of(null, cues))
        assertThat(transcript.within(CardClipWindow(1.0, 2.0), 10.0).map { it.text }).containsExactly("Un.", "Deux.").inOrder()
        assertThat(transcript.within(CardClipWindow(8.0, 2.0), 10.0).map { it.text }).containsExactly("Trois.")
        assertThat(transcript.within(null, 10.0)).hasSize(3)
    }

    @Test
    fun `nothing said is no transcript`() {
        assertThat(ImagerTranscript.of("  ")).isNull()
        assertThat(ImagerTranscript.of(null, listOf(AudioTranscriptCue(0, " ")))).isNull()
    }
}
