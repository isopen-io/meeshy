package me.meeshy.sdk.model.chrome

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class RollingCountTest {

    @Test
    fun `en montee le depassement du ressort n'affiche jamais plus que la cible`() {
        assertThat(RollingCount.shown(animated = 12.6f, from = 3, to = 12)).isEqualTo(12)
    }

    @Test
    fun `en descente le depassement n'affiche jamais moins que la cible`() {
        assertThat(RollingCount.shown(animated = 1.4f, from = 9, to = 2)).isEqualTo(2)
    }

    @Test
    fun `en cours de course la valeur arrondie s'affiche`() {
        assertThat(RollingCount.shown(animated = 6.6f, from = 3, to = 12)).isEqualTo(7)
    }

    @Test
    fun `un rebond sous le depart ne sort pas de l'intervalle parcouru`() {
        assertThat(RollingCount.shown(animated = 2.2f, from = 3, to = 12)).isEqualTo(3)
    }

    @Test
    fun `immobile la valeur est la cible`() {
        assertThat(RollingCount.shown(animated = 5f, from = 5, to = 5)).isEqualTo(5)
    }
}
