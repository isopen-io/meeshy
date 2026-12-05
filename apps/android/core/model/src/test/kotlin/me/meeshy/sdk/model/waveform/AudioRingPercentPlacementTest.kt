package me.meeshy.sdk.model.waveform

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * Où s'écrit le pourcentage d'un anneau d'avancement, hôte par hôte, comme iOS (#21856) : sous l'anneau pour le lecteur
 * d'un message ou d'un commentaire (`AudioPlayerPlayControl`), à midi sur le trait pour l'échantillon de voix
 * (`MeeshyWavePlayer`), nulle part pour le mini-lecteur, le plein écran et la réponse citée (`showsPercent: false`).
 */
class AudioRingPercentPlacementTest {

    @Test
    fun `le lecteur d un message ecrit son pourcentage sous l anneau`() {
        assertThat(AudioRingPercentPlacement.of(AudioRingHost.PLAYER)).isEqualTo(AudioRingPercentPlacement.BELOW)
    }

    @Test
    fun `l echantillon de voix l ecrit a midi sur le trait`() {
        assertThat(AudioRingPercentPlacement.of(AudioRingHost.VOICE_SAMPLE)).isEqualTo(AudioRingPercentPlacement.ON_STROKE)
    }

    @Test
    fun `le mini lecteur, le plein ecran et la reponse citee n en ecrivent aucun`() {
        listOf(AudioRingHost.MINI_PLAYER, AudioRingHost.FULLSCREEN, AudioRingHost.QUOTED_REPLY)
            .forEach { assertThat(AudioRingPercentPlacement.of(it)).isEqualTo(AudioRingPercentPlacement.NONE) }
    }
}
