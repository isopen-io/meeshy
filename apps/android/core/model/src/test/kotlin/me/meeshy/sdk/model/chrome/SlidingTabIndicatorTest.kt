package me.meeshy.sdk.model.chrome

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class SlidingTabIndicatorTest {

    @Test
    fun `le trait du premier onglet part du bord de depart`() {
        assertThat(SlidingTabIndicator.startFraction(index = 0, count = 3, isRtl = false)).isEqualTo(0f)
    }

    @Test
    fun `le trait du dernier onglet occupe le dernier tiers`() {
        assertThat(SlidingTabIndicator.startFraction(index = 2, count = 3, isRtl = false)).isWithin(1e-6f).of(2f / 3f)
    }

    @Test
    fun `en lecture de droite a gauche le premier onglet est a droite`() {
        assertThat(SlidingTabIndicator.startFraction(index = 0, count = 3, isRtl = true)).isWithin(1e-6f).of(2f / 3f)
        assertThat(SlidingTabIndicator.startFraction(index = 2, count = 3, isRtl = true)).isEqualTo(0f)
    }

    @Test
    fun `la largeur du trait est celle d'un onglet`() {
        assertThat(SlidingTabIndicator.widthFraction(count = 4)).isEqualTo(0.25f)
    }

    @Test
    fun `un index hors bornes est ramene sur un onglet existant`() {
        assertThat(SlidingTabIndicator.startFraction(index = 7, count = 3, isRtl = false)).isWithin(1e-6f).of(2f / 3f)
        assertThat(SlidingTabIndicator.startFraction(index = -1, count = 3, isRtl = false)).isEqualTo(0f)
    }

    @Test
    fun `sans onglet il n'y a ni largeur ni position`() {
        assertThat(SlidingTabIndicator.widthFraction(count = 0)).isEqualTo(0f)
        assertThat(SlidingTabIndicator.startFraction(index = 0, count = 0, isRtl = false)).isEqualTo(0f)
    }
}
