package me.meeshy.sdk.model.media

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class AudioTrackShapeTest {
    @Test fun `chaque nature a sa forme et le vocal garde l onde`() {
        assertThat(AudioTrackShape.of(AudioPresentation.VOICE)).isEqualTo(AudioTrackShape.WAVE)
        assertThat(AudioTrackShape.of(AudioPresentation.VOICEMAIL)).isEqualTo(AudioTrackShape.WAVE)
        assertThat(AudioTrackShape.of(AudioPresentation.TALKIE)).isEqualTo(AudioTrackShape.SPECTRUM)
        assertThat(AudioTrackShape.of(AudioPresentation.FILE)).isEqualTo(AudioTrackShape.CAPSULE)
    }

    @Test fun `seule l onde porte le compteur ecoule au centre`() {
        assertThat(AudioTrackShape.WAVE.showsCenteredCounter).isTrue()
        assertThat(AudioTrackShape.SPECTRUM.showsCenteredCounter).isFalse()
        assertThat(AudioTrackShape.CAPSULE.showsCenteredCounter).isFalse()
    }
}

class TalkieSpectrumTest {
    private val loudAtStart = List(100) { if (it < 50) 1f else 0.05f }

    @Test fun `le spectre est symetrique avec un nombre impair de barres`() {
        val bars = TalkieSpectrum.heightsDp(List(100) { (it % 10) / 10f }, fraction = 0.37)
        assertThat(bars.size % 2).isEqualTo(1)
        assertThat(bars).isEqualTo(bars.reversed())
    }

    @Test fun `le spectre represente le son joue a l instant et non le message entier`() {
        val early = TalkieSpectrum.heightsDp(loudAtStart, fraction = 0.2)
        val late = TalkieSpectrum.heightsDp(loudAtStart, fraction = 0.8)
        assertThat(early.sum()).isGreaterThan(late.sum())
    }

    @Test fun `la barre centrale domine et toutes restent dans la bande`() {
        val bars = TalkieSpectrum.heightsDp(List(100) { 1f }, fraction = 0.5)
        val center = bars[bars.size / 2]
        assertThat(bars.max()).isEqualTo(center)
        bars.forEach {
            assertThat(it).isAtLeast(TalkieSpectrum.MIN_BAR_DP)
            assertThat(it).isAtMost(TalkieSpectrum.MAX_BAR_DP)
        }
    }

    @Test fun `sans echantillons ou position invalide le spectre reste visible et borne`() {
        val empty = TalkieSpectrum.heightsDp(emptyList(), fraction = Double.NaN)
        assertThat(empty.size).isEqualTo(TalkieSpectrum.BAR_COUNT)
        empty.forEach { assertThat(it).isGreaterThan(TalkieSpectrum.MIN_BAR_DP) }
        assertThat(TalkieSpectrum.heightsDp(loudAtStart, fraction = 7.0)).hasSize(TalkieSpectrum.BAR_COUNT)
    }
}

class AudioFileCapsuleTest {
    @Test fun `au repos la capsule annonce la duree entiere`() {
        assertThat(AudioFileCapsule.clockLabel(durationSeconds = 245.0, elapsedSeconds = 0.0)).isEqualTo("4:05")
    }

    @Test fun `en avancant l horodateur diminue`() {
        assertThat(AudioFileCapsule.clockLabel(245.0, 5.0)).isEqualTo("−4:00")
        assertThat(AudioFileCapsule.clockLabel(245.0, 125.0)).isEqualTo("−2:00")
        assertThat(AudioFileCapsule.remainingSeconds(245.0, 125.0)).isEqualTo(120.0)
    }

    @Test fun `le temps restant ne devient jamais negatif ni invalide`() {
        assertThat(AudioFileCapsule.remainingSeconds(10.0, 30.0)).isEqualTo(0.0)
        assertThat(AudioFileCapsule.remainingSeconds(10.0, Double.NaN)).isEqualTo(10.0)
        assertThat(AudioFileCapsule.clockLabel(Double.NaN, 3.0)).isNull()
    }

    @Test fun `au dela d une heure l horodateur garde les heures`() {
        assertThat(AudioFileCapsule.clockLabel(7328.0, 1.0)).isEqualTo("−2:02:07")
    }

    @Test fun `la capsule est un cercle allonge plus haute que la barre de l onde`() {
        assertThat(AudioFileCapsule.HEIGHT_DP).isGreaterThan(20f)
        assertThat(AudioFileCapsule.cornerRadiusDp()).isEqualTo(AudioFileCapsule.HEIGHT_DP / 2f)
    }
}
