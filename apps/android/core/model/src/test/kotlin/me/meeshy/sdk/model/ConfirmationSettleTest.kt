package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ConfirmationSettleTest {

    @Test
    fun `une confirmation reste visible avant que la fiche se ferme`() {
        assertThat(ConfirmationSettle.dismissDelayMillis(reduceMotion = false)).isEqualTo(900L)
    }

    @Test
    fun `sous reduire les animations la fiche se ferme aussitot`() {
        assertThat(ConfirmationSettle.dismissDelayMillis(reduceMotion = true)).isEqualTo(0L)
    }

    @Test
    fun `l envoi reste inerte une fois la confirmation affichee`() {
        assertThat(ConfirmationSettle.acceptsTap(confirmed = true)).isFalse()
        assertThat(ConfirmationSettle.acceptsTap(confirmed = false)).isTrue()
    }
}
