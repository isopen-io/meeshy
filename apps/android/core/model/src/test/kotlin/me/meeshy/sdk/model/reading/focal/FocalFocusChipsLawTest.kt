package me.meeshy.sdk.model.reading.focal

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class FocalFocusChipsLawTest {

    @Test
    fun `l opacite du fond d une puce suit le mode`() {
        assertThat(FocalFocusChipsLaw.fillOpacity(isDark = false)).isEqualTo(0.14f)
        assertThat(FocalFocusChipsLaw.fillOpacity(isDark = true)).isEqualTo(0.18f)
    }

    @Test
    fun `l appui long d une reaction dure 400 ms`() {
        assertThat(FocalFocusChipsLaw.REACTION_LONG_PRESS_MS).isEqualTo(400L)
    }
}
