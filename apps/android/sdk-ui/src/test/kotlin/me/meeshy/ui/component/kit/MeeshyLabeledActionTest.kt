package me.meeshy.ui.component.kit

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** K32 — l'action libellée et sa grille : le disque est celui de K02, mis à l'échelle ; la grille ne laisse jamais une action seule. */
class MeeshyLabeledActionTest {

    private fun action(
        kind: MeeshyGlassButtonKind = MeeshyGlassButtonKind.Normal,
        size: MeeshyLabeledActionSize = MeeshyLabeledActionSize.S60,
        isPending: Boolean = false,
        isFeatured: Boolean = false,
        isEnabled: Boolean = true,
    ) = MeeshyLabeledActionRecipe.resolve(kind, size, isPending, isFeatured, isEnabled, hasValue = false)

    private fun grid(
        width: Double,
        count: Int,
        columns: MeeshyActionColumns = MeeshyActionColumns.Adaptive(MeeshyActionGridRecipe.PHONE_MAX_COLUMNS),
        textScale: Double = 1.0,
        size: MeeshyLabeledActionSize? = null,
    ) = MeeshyActionGridRecipe.resolve(width, count, columns, textScale, size)

    @Test
    fun `le disque fait 36 56 60 ou 64 et l echelle de K02 est le diametre sur 48`() {
        assertThat(MeeshyLabeledActionSize.entries.map { action(size = it).diameter }).containsExactly(36.0, 56.0, 60.0, 64.0).inOrder()
        assertThat(action(size = MeeshyLabeledActionSize.S60).faceScale).isWithin(1e-9).of(60.0 / 48.0)
    }

    @Test
    fun `le glyphe est 18 26 28 ou 30 et 40 pour l action mise en avant de 96`() {
        assertThat(MeeshyLabeledActionSize.entries.map { action(size = it).glyphSize }).containsExactly(18.0, 26.0, 28.0, 30.0).inOrder()
        assertThat(action(isFeatured = true).diameter).isEqualTo(96.0)
        assertThat(action(isFeatured = true).glyphSize).isEqualTo(40.0)
    }

    @Test
    fun `le destructif va dans la bande a 56 quelle que soit la taille`() {
        val destructive = action(kind = MeeshyGlassButtonKind.Destructive, size = MeeshyLabeledActionSize.S64)
        assertThat(destructive.diameter).isEqualTo(56.0)
        assertThat(destructive.isInDestructiveBand).isTrue()
        assertThat(action().isInDestructiveBand).isFalse()
    }

    @Test
    fun `la cible fait au moins 76 sur 88`() {
        assertThat(action().minTargetWidth).isEqualTo(76.0)
        assertThat(action().minTargetHeight).isEqualTo(88.0)
    }

    @Test
    fun `en attente le glyphe baisse a 45 pour cent et un anneau tourne sans action possible`() {
        val pending = action(isPending = true)
        assertThat(pending.glyphOpacity).isEqualTo(0.45)
        assertThat(pending.showsRing).isTrue()
        assertThat(pending.isActionable).isFalse()
        assertThat(action().isActionable).isTrue()
    }

    @Test
    fun `inactive l action est a 40 pour cent et n agit pas`() {
        assertThat(action(isEnabled = false).opacity).isEqualTo(0.4)
        assertThat(action(isEnabled = false).isActionable).isFalse()
    }

    @Test
    fun `la grille loge autant de colonnes de 76 que la largeur le permet jusqu au plafond du telephone`() {
        assertThat(grid(390.0, 8).columns).isEqualTo(4)
        assertThat(grid(300.0, 8).columns).isEqualTo(3)
        assertThat(grid(100.0, 8).columns).isEqualTo(1)
        assertThat(grid(390.0, 8, MeeshyActionColumns.Fixed(3)).columns).isEqualTo(3)
        assertThat(grid(390.0, 8, MeeshyActionColumns.Fixed(0)).columns).isEqualTo(1)
    }

    @Test
    fun `une grande largeur n est plus plafonnee au telephone et le grand texte elargit la colonne`() {
        assertThat(grid(700.0, 8).columns).isEqualTo(8)
        assertThat(grid(390.0, 8, textScale = 1.6).columns).isEqualTo(3)
    }

    @Test
    fun `la largeur de colonne retranche les gouttieres de 8`() {
        assertThat(grid(390.0, 8).columnWidth).isWithin(1e-9).of((390.0 - 24.0) / 4.0)
    }

    @Test
    fun `jamais une action seule sur la derniere rangee quand on peut l eviter`() {
        assertThat(MeeshyActionGridRecipe.distribute(5, 4)).containsExactly(3, 2).inOrder()
        assertThat(MeeshyActionGridRecipe.distribute(9, 4)).containsExactly(3, 3, 3).inOrder()
        assertThat(MeeshyActionGridRecipe.distribute(8, 4)).containsExactly(4, 4).inOrder()
        assertThat(MeeshyActionGridRecipe.distribute(6, 4)).containsExactly(4, 2).inOrder()
        assertThat(MeeshyActionGridRecipe.distribute(1, 4)).containsExactly(1)
        assertThat(MeeshyActionGridRecipe.distribute(0, 4)).isEmpty()
    }

    @Test
    fun `le disque suit la largeur 56 sous 360 60 jusqu a 560 puis 64`() {
        assertThat(MeeshyActionGridRecipe.autoSize(359.0)).isEqualTo(MeeshyLabeledActionSize.S56)
        assertThat(MeeshyActionGridRecipe.autoSize(360.0)).isEqualTo(MeeshyLabeledActionSize.S60)
        assertThat(MeeshyActionGridRecipe.autoSize(560.0)).isEqualTo(MeeshyLabeledActionSize.S64)
        assertThat(grid(Double.NaN, 3).columns).isEqualTo(1)
    }

    // La taille dense (#26590, iso #26589) : la fiche serrée de la carte. Valeurs des vecteurs K32 (`dense`, `rangees`),
    // sauf la cible, qui garde les 48 dp d'Android.

    @Test
    fun `dense - le disque de K02 a 36 sans mise a l echelle, glyphe 18, mot 11 sur une ligne qui rapetisse jusqu a 80 pour cent`() {
        val dense = action(size = MeeshyLabeledActionSize.S36)

        assertThat(dense.diameter).isEqualTo(36.0)
        assertThat(dense.glyphSize).isEqualTo(18.0)
        assertThat(dense.faceSize).isEqualTo(MeeshyGlassButtonSize.S36)
        assertThat(dense.faceScale).isEqualTo(1.0)
        assertThat(dense.labelFontSize).isEqualTo(11.0)
        assertThat(dense.labelGap).isEqualTo(4.0)
        assertThat(dense.labelLines).isEqualTo(1)
        assertThat(dense.labelMinimumScale).isEqualTo(0.8)
        assertThat(dense.valueHeight).isEqualTo(16.0)
        assertThat(dense.valueGap).isEqualTo(4.0)
        assertThat(dense.badgeSize).isEqualTo(MeeshyBadgeSize.S18)
    }

    @Test
    fun `dense - petit dessin, cible intacte - au moins 48 dp de large et 56 de haut`() {
        val dense = action(size = MeeshyLabeledActionSize.S36)

        assertThat(dense.minTargetWidth).isAtLeast(48.0)
        assertThat(dense.minTargetHeight).isEqualTo(56.0)
    }

    @Test
    fun `les tailles de grille gardent le disque de 48 mis a l echelle, le mot sur deux lignes et la pastille de 22`() {
        listOf(MeeshyLabeledActionSize.S56, MeeshyLabeledActionSize.S60, MeeshyLabeledActionSize.S64).forEach { size ->
            val values = action(size = size)
            assertThat(values.faceSize).isEqualTo(MeeshyGlassButtonSize.S48)
            assertThat(values.labelLines).isEqualTo(2)
            assertThat(values.labelMinimumScale).isEqualTo(1.0)
            assertThat(values.badgeSize).isEqualTo(MeeshyBadgeSize.S22)
        }
    }

    @Test
    fun `mise en avant ou destructive, l action quitte la taille dense`() {
        assertThat(action(size = MeeshyLabeledActionSize.S36, isFeatured = true).faceSize).isEqualTo(MeeshyGlassButtonSize.S48)
        assertThat(action(kind = MeeshyGlassButtonKind.Destructive, size = MeeshyLabeledActionSize.S36).diameter).isEqualTo(56.0)
    }

    @Test
    fun `la largeur ne choisit jamais la taille dense - l hote la demande`() {
        (0..1400 step 10).forEach { width ->
            assertThat(MeeshyActionGridRecipe.autoSize(width.toDouble())).isNotEqualTo(MeeshyLabeledActionSize.S36)
            assertThat(grid(width.toDouble(), 4).size).isNotEqualTo(MeeshyLabeledActionSize.S36)
        }
    }

    @Test
    fun `une rangee - toutes les actions sur une ligne tant qu elles tiennent, sinon jamais une seule (vecteurs rangees)`() {
        val dense = MeeshyLabeledActionSize.S36
        assertThat(grid(340.0, 5, MeeshyActionColumns.Row, size = dense).columns).isEqualTo(5)
        assertThat(grid(340.0, 5, MeeshyActionColumns.Row, size = dense).rows).containsExactly(5)
        assertThat(grid(340.0, 3, MeeshyActionColumns.Row, size = dense).columns).isEqualTo(3)
        assertThat(grid(340.0, 3, MeeshyActionColumns.Row, size = dense).rows).containsExactly(3)
        assertThat(grid(200.0, 5, MeeshyActionColumns.Row, size = dense).columns).isEqualTo(3)
        assertThat(grid(200.0, 5, MeeshyActionColumns.Row, size = dense).rows).containsExactly(3, 2).inOrder()
        assertThat(grid(390.0, 2, MeeshyActionColumns.Row, size = MeeshyLabeledActionSize.S60).columns).isEqualTo(2)
        assertThat(grid(390.0, 2, MeeshyActionColumns.Row, size = MeeshyLabeledActionSize.S60).rows).containsExactly(2)
    }

    @Test
    fun `dense - colonnes d au moins 52, 76 en grande police, et la grille garde la taille demandee`() {
        (200..800 step 20).forEach { width ->
            (1..7).forEach { count ->
                val values = grid(width.toDouble(), count, MeeshyActionColumns.Row, size = MeeshyLabeledActionSize.S36)
                assertThat(values.minColumn).isEqualTo(52.0)
                assertThat(values.columnWidth).isAtLeast(52.0)
                assertThat(values.size).isEqualTo(MeeshyLabeledActionSize.S36)
                assertThat(values.rows.sum()).isEqualTo(count)
                if (count > 1) assertThat(values.rows.last()).isNotEqualTo(1)
            }
        }
        assertThat(grid(340.0, 5, MeeshyActionColumns.Row, textScale = 2.0, size = MeeshyLabeledActionSize.S36).minColumn).isEqualTo(76.0)
    }

    @Test
    fun `les rangees denses sont espacees de 8, les autres de 18`() {
        assertThat(MeeshyActionGridRecipe.rowSpacing(MeeshyLabeledActionSize.S36)).isEqualTo(8.0)
        assertThat(MeeshyActionGridRecipe.rowSpacing(MeeshyLabeledActionSize.S60)).isEqualTo(18.0)
        assertThat(MeeshyActionGridRecipe.rowSpacing(null)).isEqualTo(18.0)
    }

    @Test
    fun `la voix suit les vecteurs - l attente, la valeur, puis la pastille par son libelle, telle qu elle se voit sinon`() {
        assertThat(MeeshyLabeledActionSpeech.value(pending = null, value = null, badge = "2", badgeLabel = "2 messages non lus"))
            .isEqualTo("2 messages non lus")
        assertThat(MeeshyLabeledActionSpeech.value(pending = null, value = null, badge = "2", badgeLabel = null)).isEqualTo("2")
        assertThat(MeeshyLabeledActionSpeech.value(pending = "En cours", value = "Sera envoyé", badge = "99+", badgeLabel = "150 messages non lus"))
            .isEqualTo("En cours, Sera envoyé, 150 messages non lus")
        assertThat(MeeshyLabeledActionSpeech.value(pending = null, value = null, badge = null, badgeLabel = "2 messages non lus")).isEmpty()
        assertThat(MeeshyLabeledActionSpeech.value(pending = null, value = "", badge = "", badgeLabel = null)).isEmpty()
    }
}
