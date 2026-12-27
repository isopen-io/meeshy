package me.meeshy.ui.component.capture

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** La protection d'une fenêtre suit le compte de ceux qui la demandent, jamais le dernier venu (#18831, #26549). */
class SecureHoldsTest {

    @Test
    fun `le fil qui sort ne retire pas la protection du fil qui entre`() {
        val holds = SecureHolds()
        assertThat(holds.acquire()).isTrue()
        assertThat(holds.acquire()).isFalse()
        assertThat(holds.release()).isFalse()
        assertThat(holds.release()).isTrue()
    }

    @Test
    fun `une liberation de trop ne retire rien`() {
        assertThat(SecureHolds().release()).isFalse()
    }

    @Test
    fun `une fenetre deja protegee le reste quand la derniere demande s'en va`() {
        val holds = SecureHolds()
        assertThat(holds.acquire(alreadySecure = true)).isFalse()
        assertThat(holds.release()).isFalse()

        assertThat(holds.acquire()).isTrue()
        assertThat(holds.release()).isTrue()
    }
}
