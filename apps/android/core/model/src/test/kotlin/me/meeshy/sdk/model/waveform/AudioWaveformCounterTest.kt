package me.meeshy.sdk.model.waveform

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Miroir de `AudioWaveformChipLaw.label` d'iOS (#21526, #21749) : un SEUL compteur sur l'onde. */
class AudioWaveformCounterTest {
    @Test fun `au repos le compteur dit la duree totale`() {
        assertThat(AudioWaveformCounter.label(durationSeconds = 7.0, elapsedSeconds = 0.0, fraction = 0.0)).isEqualTo("0:07")
    }

    @Test fun `en lecture la duree decompte et ne dit jamais le temps lu`() {
        assertThat(AudioWaveformCounter.label(durationSeconds = 7.0, elapsedSeconds = 4.0, fraction = 0.57)).isEqualTo("0:03")
    }

    @Test fun `une position au repos suffit a lancer le decompte`() {
        assertThat(AudioWaveformCounter.label(durationSeconds = 10.0, elapsedSeconds = 0.0, fraction = 0.5)).isEqualTo("0:10")
        assertThat(AudioWaveformCounter.label(durationSeconds = 10.0, elapsedSeconds = 5.0, fraction = 0.5)).isEqualTo("0:05")
    }

    @Test fun `le decompte ne passe jamais sous zero`() {
        assertThat(AudioWaveformCounter.label(durationSeconds = 7.0, elapsedSeconds = 9.0, fraction = 1.0)).isEqualTo("0:00")
    }

    @Test fun `une duree d une heure ou plus se dit en heures`() {
        assertThat(AudioWaveformCounter.label(durationSeconds = 6728.0, elapsedSeconds = 0.0, fraction = 0.0)).isEqualTo("1:52:08")
    }

    @Test fun `une duree inconnue ne dit rien plutot que zero`() {
        assertThat(AudioWaveformCounter.label(durationSeconds = 0.0, elapsedSeconds = 0.0, fraction = 0.0)).isNull()
        assertThat(AudioWaveformCounter.label(durationSeconds = Double.NaN, elapsedSeconds = 1.0, fraction = 0.1)).isNull()
        assertThat(AudioWaveformCounter.label(durationSeconds = Double.POSITIVE_INFINITY, elapsedSeconds = 1.0, fraction = 0.1)).isNull()
    }
}
