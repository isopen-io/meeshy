package me.meeshy.sdk.model.fullscreen

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class AudioDialCounterPlacementTest {
    @Test fun `le compteur se pose a six heures sur l orbite du curseur`() {
        val (x, y) = AudioDialGeometry.counterOffset(cursorOrbit = 78f)
        assertThat(x).isWithin(1e-3f).of(0f)
        assertThat(y).isWithin(1e-3f).of(78f)
    }

    @Test fun `il est a l oppose de midi ou l anneau du bouton porte le pourcentage`() {
        assertThat(AudioDialGeometry.COUNTER_TURN).isEqualTo(0.5)
        assertThat(AudioDialGeometry.fraction(x = 50f, y = 100f, width = 100f, height = 100f)).isWithin(1e-9).of(AudioDialGeometry.COUNTER_TURN)
    }

    @Test fun `le compteur dit l ecoule puis le total et se passe de ce qui manque`() {
        assertThat(AudioDialGeometry.counterText("0:12", "0:30")).isEqualTo("0:12 / 0:30")
        assertThat(AudioDialGeometry.counterText("0:12", "")).isEqualTo("0:12")
        assertThat(AudioDialGeometry.counterText("", "0:30")).isEqualTo("0:30")
    }
}
