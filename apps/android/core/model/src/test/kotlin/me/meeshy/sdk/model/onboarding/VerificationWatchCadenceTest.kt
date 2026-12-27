package me.meeshy.sdk.model.onboarding

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class VerificationWatchCadenceTest {

    @Test
    fun `l'attente s'allonge puis se tient a trente secondes`() {
        assertThat((0..5).map(VerificationWatchCadence::delayMillis))
            .containsExactly(5_000L, 10_000L, 20_000L, 30_000L, 30_000L, 30_000L).inOrder()
    }

    @Test
    fun `une minute de carte ouverte coute trois relectures au lieu de douze`() {
        var elapsed = 0L
        var readings = 0
        while (elapsed + VerificationWatchCadence.delayMillis(readings) <= 60_000L) {
            elapsed += VerificationWatchCadence.delayMillis(readings)
            readings++
        }

        assertThat(readings).isEqualTo(3)
    }
}
