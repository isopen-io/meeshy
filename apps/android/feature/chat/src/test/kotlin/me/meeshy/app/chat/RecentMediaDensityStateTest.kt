package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** La densité que la Galerie garde, au bouton comme au pincement (#25161). */
class RecentMediaDensityStateTest {

    private val written = mutableListOf<Int>()
    private fun density(kept: Int = 0) = RecentMediaDensityState(read = { kept }, write = { written += it })

    @Test
    fun `la densite choisie se garde, la meme ne se reecrit pas`() {
        val density = density()
        assertThat(density.columns).isEqualTo(4)
        density.choose(6)
        density.choose(6)
        assertThat(density.columns).isEqualTo(6)
        assertThat(written).containsExactly(6)
        assertThat(density(kept = 2).columns).isEqualTo(2)
    }

    @Test
    fun `un pincement montre ses paliers et ne garde que le dernier`() {
        val density = density()
        density.pinchStarted(index = 3, top = 20)
        density.pinched(2f)
        assertThat(density.columns).isEqualTo(2)
        assertThat(written).isEmpty()
        density.pinched(0.25f)
        assertThat(density.columns).isEqualTo(8)
        density.pinchEnded()
        assertThat(density.columns).isEqualTo(8)
        assertThat(written).containsExactly(8)
    }

    @Test
    fun `un pincement revenu a son point de depart ne change rien`() {
        val density = density()
        density.pinched(1.5f)
        density.pinched(1f / 1.5f)
        density.pinchEnded()
        assertThat(density.columns).isEqualTo(4)
        assertThat(written).isEmpty()
    }
}
