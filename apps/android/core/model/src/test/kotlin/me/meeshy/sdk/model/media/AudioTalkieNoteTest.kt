package me.meeshy.sdk.model.media

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * La note talkie n'affiche que trois choses (directive porteur du 2026-12-05, #21856) : le décompte du temps restant,
 * le pourcentage et la durée totale. Ni transcription, ni « Transcrire », ni puce de vitesse.
 */
class AudioTalkieNoteTest {

    @Test
    fun `le talkie ne porte ni transcription ni vitesse`() {
        assertThat(AudioPresentation.TALKIE.showsTranscription).isFalse()
        assertThat(AudioPresentation.TALKIE.showsSpeed).isFalse()
    }

    @Test
    fun `les autres natures gardent transcription et vitesse`() {
        listOf(AudioPresentation.VOICE, AudioPresentation.VOICEMAIL, AudioPresentation.FILE).forEach { presentation ->
            assertThat(presentation.showsTranscription).isTrue()
            assertThat(presentation.showsSpeed).isTrue()
        }
    }

    @Test
    fun `au repos le decompte part de la duree entiere a cote de la duree totale`() {
        val clocks = AudioTalkieClocks.of(durationSeconds = 7.0, elapsedSeconds = 0.0)
        assertThat(clocks).isEqualTo(AudioTalkieClocks(remaining = "-0:07", total = "0:07"))
    }

    @Test
    fun `en lecture le decompte dit le temps restant, la duree totale ne bouge pas`() {
        val clocks = AudioTalkieClocks.of(durationSeconds = 7.0, elapsedSeconds = 4.2)
        assertThat(clocks).isEqualTo(AudioTalkieClocks(remaining = "-0:02", total = "0:07"))
    }

    @Test
    fun `le decompte ne passe jamais sous zero`() {
        assertThat(AudioTalkieClocks.of(durationSeconds = 3.0, elapsedSeconds = 9.0)?.remaining).isEqualTo("-0:00")
    }

    @Test
    fun `une duree inconnue n'affiche aucune horloge`() {
        assertThat(AudioTalkieClocks.of(durationSeconds = 0.0, elapsedSeconds = 0.0)).isNull()
        assertThat(AudioTalkieClocks.of(durationSeconds = Double.NaN, elapsedSeconds = 0.0)).isNull()
    }
}
