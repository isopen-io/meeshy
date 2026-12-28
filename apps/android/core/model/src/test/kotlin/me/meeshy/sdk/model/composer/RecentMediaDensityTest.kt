package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** La densité de la Galerie, mêmes paliers qu'iOS (`RecentMediaDensity`). */
class RecentMediaDensityTest {

    @Test
    fun `les boutons vont de une a huit images par rangee et s'arretent au bout`() {
        assertThat(RecentMediaDensity.more(4)).isEqualTo(5)
        assertThat(RecentMediaDensity.more(8)).isEqualTo(8)
        assertThat(RecentMediaDensity.fewer(1)).isEqualTo(1)
        assertThat(RecentMediaDensity.offersMore(8)).isFalse()
        assertThat(RecentMediaDensity.offersFewer(1)).isFalse()
        assertThat(RecentMediaDensity.offersStandard(4)).isFalse()
        assertThat(RecentMediaDensity.offersStandard(3)).isTrue()
    }

    @Test
    fun `une densite jamais reglee est celle d'origine, une valeur hors plage revient dedans`() {
        assertThat(RecentMediaDensity.stored(0)).isEqualTo(4)
        assertThat(RecentMediaDensity.stored(6)).isEqualTo(6)
        assertThat(RecentMediaDensity.stored(99)).isEqualTo(8)
    }

    @Test
    fun `le pincement regle par paliers et se defait en revenant`() {
        assertThat(RecentMediaDensity.columns(base = 4, scale = 2f)).isEqualTo(2)
        assertThat(RecentMediaDensity.columns(base = 4, scale = 0.5f)).isEqualTo(8)
        assertThat(RecentMediaDensity.columns(base = 4, scale = 1.05f)).isEqualTo(4)
        assertThat(RecentMediaDensity.columns(base = 4, scale = 0f)).isEqualTo(4)
        assertThat(RecentMediaDensity.columns(base = 4, scale = Float.NaN)).isEqualTo(4)
    }

    @Test
    fun `le cercle laisse toujours le corps de la tuile a toucher`() {
        assertThat(RecentMediaDensity.circleTarget(100f)).isEqualTo(44f)
        assertThat(RecentMediaDensity.circleTarget(40f)).isWithin(0.01f).of(22f)
        assertThat(RecentMediaDensity.circleTarget(-1f)).isEqualTo(0f)
    }

    @Test
    fun `la bande parait en selection ou panneau agrandi, jamais au repos`() {
        assertThat(RecentMediaBandLaw.shows(selectionActive = false, expanded = false)).isFalse()
        assertThat(RecentMediaBandLaw.shows(selectionActive = true, expanded = false)).isTrue()
        assertThat(RecentMediaBandLaw.shows(selectionActive = false, expanded = true)).isTrue()
    }
}
