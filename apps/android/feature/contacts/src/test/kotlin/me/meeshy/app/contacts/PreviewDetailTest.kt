package me.meeshy.app.contacts

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * La ligne de détail de l'aperçu d'un ami (#24046) : le lieu et la fraîcheur ; le cercle, que l'avatar porte déjà, ne
 * s'écrit plus, et la voix le garde.
 */
class PreviewDetailTest {
    @Test
    fun `la ligne montre le lieu et la fraicheur, sans le cercle`() {
        val detail = PreviewDetail.of(circle = "Sang", place = "Belleville", fresh = "il y a 4 min")

        assertThat(detail.shown).isEqualTo("Belleville · il y a 4 min")
    }

    @Test
    fun `sans lieu nomme, l age seul`() {
        assertThat(PreviewDetail.of(circle = "Sang", place = null, fresh = "il y a 4 min").shown).isEqualTo("il y a 4 min")
    }

    @Test
    fun `la voix garde le cercle devant le lieu et la fraicheur`() {
        val detail = PreviewDetail.of(circle = "Sang", place = "Belleville", fresh = "il y a 4 min")

        assertThat(detail.spoken).isEqualTo("Sang · Belleville · il y a 4 min")
    }

    @Test
    fun `sans position partagee, rien ne s affiche et le cercle reste a dire`() {
        val detail = PreviewDetail.of(circle = "Sang", place = null, fresh = null)

        assertThat(detail.shown).isNull()
        assertThat(detail.spoken).isEqualTo("Sang")
    }

    @Test
    fun `sans cercle ni position, rien a montrer ni a dire`() {
        assertThat(PreviewDetail.of(circle = null, place = null, fresh = null)).isEqualTo(PreviewDetail(shown = null, spoken = null))
    }

    @Test
    fun `la batterie, montree une seule fois sur l avatar, se dit avec le nom (#24050)`() {
        assertThat(previewNameSpoken("Inès", circle = null, battery = "Batterie de Inès : 18 %")).isEqualTo("Inès, Batterie de Inès : 18 %")
        assertThat(previewNameSpoken("Inès", circle = "Sang", battery = "Batterie de Inès : 18 %"))
            .isEqualTo("Inès, Sang, Batterie de Inès : 18 %")
    }

    @Test
    fun `sans cercle a dire ni batterie servie, le nom se lit tel quel`() {
        assertThat(previewNameSpoken("Inès", circle = null, battery = null)).isNull()
        assertThat(previewNameSpoken("Inès", circle = "Sang", battery = null)).isEqualTo("Inès, Sang")
    }
}
