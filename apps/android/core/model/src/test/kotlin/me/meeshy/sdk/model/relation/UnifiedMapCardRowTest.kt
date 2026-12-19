package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * LA RANGÉE DE FICHES DE LA CARTE UNIFIÉE, SUR ANDROID (#22647) — iso `UnifiedMapCardRow` (iOS, vues A2 et A3) : des fiches
 * de même largeur, centrées, les voisines dépassant des bords ; la fiche arrêtée est la plus proche du centre, un rebond en
 * bout reste sur la fiche du bout ; seules la centrée et ses voisines se montent ; tirer vers le bas désélectionne.
 */
class UnifiedMapCardRowTest {

    @Test
    fun `toutes les fiches ont la meme largeur et laissent depasser leurs voisines`() {
        val metrics = UnifiedMapCardRow.metrics(containerWidth = 390.0)

        assertThat(metrics.cardWidth).isEqualTo(390.0 - 2 * (UnifiedMapCardRow.PEEK + UnifiedMapCardRow.SPACING))
        assertThat(metrics.inset).isEqualTo((390.0 - metrics.cardWidth) / 2)
        assertThat(metrics.stride).isEqualTo(metrics.cardWidth + UnifiedMapCardRow.SPACING)
    }

    @Test
    fun `sur grand ecran la fiche ne depasse pas sa largeur maximale et reste centree`() {
        val metrics = UnifiedMapCardRow.metrics(containerWidth = 1_000.0)

        assertThat(metrics.cardWidth).isEqualTo(UnifiedMapCardRow.MAXIMUM_CARD_WIDTH)
        assertThat(metrics.inset).isEqualTo(290.0)
    }

    @Test
    fun `un conteneur trop etroit rend une fiche de largeur nulle, jamais negative`() {
        assertThat(UnifiedMapCardRow.metrics(containerWidth = 40.0).cardWidth).isEqualTo(0.0)
    }

    @Test
    fun `la fiche arretee est la plus proche du centre, et un rebond en bout reste sur la fiche du bout`() {
        val metrics = UnifiedMapCardRow.metrics(containerWidth = 390.0)

        assertThat(UnifiedMapCardRow.settledIndex(scrolled = metrics.stride * 0.6, metrics = metrics, count = 3)).isEqualTo(1)
        assertThat(UnifiedMapCardRow.settledIndex(scrolled = -80.0, metrics = metrics, count = 3)).isEqualTo(0)
        assertThat(UnifiedMapCardRow.settledIndex(scrolled = metrics.stride * 9, metrics = metrics, count = 3)).isEqualTo(2)
        assertThat(UnifiedMapCardRow.settledIndex(scrolled = 0.0, metrics = metrics, count = 0)).isNull()
    }

    @Test
    fun `la fiche arretee choisit la personne du rail a cette place`() {
        val metrics = UnifiedMapCardRow.metrics(containerWidth = 390.0)

        assertThat(UnifiedMapCardRow.settledId(metrics.stride * 2, metrics, listOf("awa", "leo", "mina"))).isEqualTo("mina")
        assertThat(UnifiedMapCardRow.settledId(0.0, metrics, emptyList())).isNull()
    }

    @Test
    fun `seules la fiche centree et ses voisines se montent`() {
        val rail = listOf("a", "b", "c", "d", "e")

        assertThat(UnifiedMapCardRow.mounted(around = "c", rail = rail)).containsExactly("b", "c", "d")
        assertThat(UnifiedMapCardRow.mounted(around = "a", rail = rail)).containsExactly("a", "b")
        assertThat(UnifiedMapCardRow.mounted(around = "z", rail = rail)).containsExactly("a", "b")
        assertThat(UnifiedMapCardRow.mounted(around = "a", rail = emptyList())).isEmpty()
    }

    @Test
    fun `la rangee s'ouvre sur la personne choisie, ou sur la premiere`() {
        assertThat(UnifiedMapCardRow.index(of = "leo", rail = listOf("awa", "leo"))).isEqualTo(1)
        assertThat(UnifiedMapCardRow.index(of = "sofia", rail = listOf("awa", "leo"))).isEqualTo(0)
        assertThat(UnifiedMapCardRow.index(of = null, rail = listOf("awa", "leo"))).isEqualTo(0)
    }

    @Test
    fun `tirer les fiches vers le bas desselectionne, un geste lateral ou court non`() {
        assertThat(UnifiedMapCardRow.dismisses(translationX = 10.0, translationY = 80.0)).isTrue()
        assertThat(UnifiedMapCardRow.dismisses(translationX = 120.0, translationY = 80.0)).isFalse()
        assertThat(UnifiedMapCardRow.dismisses(translationX = 0.0, translationY = 40.0)).isFalse()
        assertThat(UnifiedMapCardRow.dismisses(translationX = 0.0, translationY = -90.0)).isFalse()
    }
}
