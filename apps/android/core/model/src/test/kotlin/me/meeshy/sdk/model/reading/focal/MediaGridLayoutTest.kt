package me.meeshy.sdk.model.reading.focal

import com.google.common.truth.Truth.assertThat
import kotlin.math.abs
import org.junit.Test

/**
 * Ce que la loi de grille garantit par construction, en plus de ce que ses vecteurs fixent cas par cas : le repli et le
 * bornage des rapports, la forme de chaque grille, et le balayage de toutes les combinaisons de rapports — aucune case
 * ne sort de la grille, deux cases ne se recouvrent jamais, chaque rangée remplit la largeur.
 */
class MediaGridLayoutTest {

    private val eps = 1e-9

    @Test
    fun `un rapport inconnu, nul, negatif ou non fini vaut 4 sur 3`() {
        listOf(null, 0.0, -1.0, -0.001, Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY).forEach { raw ->
            assertThat(MediaGridLayout.ratio(raw)).isEqualTo(4.0 / 3.0)
        }
    }

    @Test
    fun `un rapport est borne entre 0,6 et 1,8`() {
        assertThat(MediaGridLayout.ratio(0.2)).isEqualTo(0.6)
        assertThat(MediaGridLayout.ratio(0.6)).isEqualTo(0.6)
        assertThat(MediaGridLayout.ratio(1.0)).isEqualTo(1.0)
        assertThat(MediaGridLayout.ratio(1.8)).isEqualTo(1.8)
        assertThat(MediaGridLayout.ratio(5.0)).isEqualTo(1.8)
    }

    @Test
    fun `les dimensions d une piece disent son rapport, ou rien`() {
        assertThat(MediaGridLayout.ratioOf(4000, 3000)).isWithin(eps).of(4.0 / 3.0)
        assertThat(MediaGridLayout.ratioOf(1080, 1920)).isWithin(eps).of(0.5625)
        assertThat(MediaGridLayout.ratioOf(null, 100)).isNull()
        assertThat(MediaGridLayout.ratioOf(100, null)).isNull()
        assertThat(MediaGridLayout.ratioOf(0, 100)).isNull()
        assertThat(MediaGridLayout.ratioOf(100, -1)).isNull()
    }

    @Test
    fun `les constantes sont celles de la loi partagee`() {
        assertThat(MediaGridLayout.SPACING).isEqualTo(2.0)
        assertThat(MediaGridLayout.FALLBACK_RATIO).isEqualTo(4.0 / 3.0)
        assertThat(MediaGridLayout.RATIO_MIN).isEqualTo(0.6)
        assertThat(MediaGridLayout.RATIO_MAX).isEqualTo(1.8)
        assertThat(MediaGridLayout.MAX_CELLS).isEqualTo(4)
    }

    @Test
    fun `une seule piece, aucune ou une largeur qui n est pas positive ne font pas une grille`() {
        assertThat(MediaGridLayout.of(300.0, listOf(1.5))).isNull()
        assertThat(MediaGridLayout.of(300.0, emptyList())).isNull()
        assertThat(MediaGridLayout.of(0.0, listOf(1.5, 1.5))).isNull()
        assertThat(MediaGridLayout.of(-10.0, listOf(1.5, 1.5))).isNull()
        assertThat(MediaGridLayout.of(Double.NaN, listOf(1.5, 1.5))).isNull()
    }

    @Test
    fun `seules les quatre premieres pieces comptent`() {
        val four = MediaGridLayout.of(300.0, listOf(1.0, 0.75, 1.5, 0.6))
        assertThat(MediaGridLayout.of(300.0, listOf(1.0, 0.75, 1.5, 0.6, 1.8))).isEqualTo(four)
        assertThat(MediaGridLayout.of(300.0, listOf(1.0, 0.75, 1.5, 0.6) + List(5) { 0.6 })).isEqualTo(four)
        assertThat(four!!.cells).hasSize(4)
    }

    @Test
    fun `une paire a une case par piece et la hauteur de ses rapports, jamais sous 0,3 fois la largeur`() {
        val landscapes = MediaGridLayout.of(300.0, listOf(4.0 / 3.0, 4.0 / 3.0))!!
        assertThat(landscapes.cells).hasSize(2)
        assertThat(landscapes.height).isWithin(eps).of(298.0 / (8.0 / 3.0))
        val panoramas = MediaGridLayout.of(300.0, listOf(1.8, 1.8))!!
        assertThat(panoramas.height).isWithin(eps).of(0.3 * 300.0)
    }

    @Test
    fun `une paire partage la largeur utile au prorata des rapports quand rien n est borne`() {
        val frame = MediaGridLayout.of(300.0, listOf(1.5, 0.75))!!
        val (first, second) = frame.cells
        assertThat(first.width / second.width).isWithin(1e-9).of(1.5 / 0.75)
        assertThat(first.width + MediaGridLayout.SPACING + second.width).isWithin(1e-9).of(300.0)
    }

    @Test
    fun `un heros ne descend jamais sous 0,55 fois la largeur et suit son rapport au dessus`() {
        assertThat(MediaGridLayout.of(300.0, listOf(1.8, 1.0, 1.0))!!.height).isWithin(eps).of(0.55 * 300.0)
        val portrait = MediaGridLayout.of(300.0, listOf(0.75, 1.0, 1.0))!!
        assertThat(portrait.height).isWithin(eps).of(298.0 * 0.6 / 0.75)
        assertThat(portrait.cells[0].height).isEqualTo(portrait.height)
    }

    @Test
    fun `les deux cases empilees a droite d un heros se partagent sa hauteur`() {
        val frame = MediaGridLayout.of(300.0, listOf(0.75, 1.0, 1.0))!!
        val (_, top, bottom) = frame.cells
        assertThat(top.x).isEqualTo(bottom.x)
        assertThat(top.height).isEqualTo(bottom.height)
        assertThat(top.height * 2 + MediaGridLayout.SPACING).isWithin(1e-9).of(frame.height)
        assertThat(bottom.y).isWithin(1e-9).of(top.height + MediaGridLayout.SPACING)
    }

    @Test
    fun `chaque rangee de quatre tient entre 0,3 et 0,5 fois la largeur`() {
        val tall = MediaGridLayout.of(300.0, listOf(0.6, 0.6, 0.6, 0.6))!!
        assertThat(tall.cells[0].height).isWithin(eps).of(0.5 * 300.0)
        assertThat(tall.cells[2].height).isWithin(eps).of(0.5 * 300.0)
        val wide = MediaGridLayout.of(300.0, listOf(1.8, 1.8, 1.8, 1.8))!!
        assertThat(wide.cells[0].height).isWithin(eps).of(0.3 * 300.0)
        assertThat(wide.cells[2].height).isWithin(eps).of(0.3 * 300.0)
    }

    @Test
    fun `un interstice plus large retrecit la largeur utile d autant`() {
        val narrow = MediaGridLayout.of(300.0, listOf(1.0, 1.0), spacing = 2.0)!!
        val wide = MediaGridLayout.of(300.0, listOf(1.0, 1.0), spacing = 6.0)!!
        assertThat(narrow.cells[0].width).isWithin(eps).of(149.0)
        assertThat(wide.cells[0].width).isWithin(eps).of(147.0)
        assertThat(wide.cells[1].x).isWithin(eps).of(147.0 + 6.0)
    }

    @Test
    fun `aucune combinaison de rapports ne fait sortir une case de la grille ni se recouvrir`() {
        val ratios: List<Double?> = listOf(null, 0.2, 0.6, 0.75, 1.0, 4.0 / 3.0, 1.8, 5.0)
        val faults = mutableListOf<String>()
        listOf(120.0, 200.0, 300.0).forEach { width ->
            (2..4).forEach { count ->
                combinations(ratios, count).forEach { pieces ->
                    val frame = checkNotNull(MediaGridLayout.of(width, pieces)) { "grille nulle pour $pieces à $width" }
                    faults += violations(frame, width, MediaGridLayout.SPACING).map { "$it ($pieces à $width)" }
                }
            }
        }
        assertThat(faults).isEmpty()
    }

    private fun combinations(source: List<Double?>, size: Int): List<List<Double?>> =
        if (size == 0) listOf(emptyList()) else source.flatMap { head -> combinations(source, size - 1).map { listOf(head) + it } }

    private fun violations(frame: MediaGridFrame, width: Double, spacing: Double): List<String> {
        val found = mutableListOf<String>()
        frame.cells.forEachIndexed { index, cell ->
            if (cell.x < -eps || cell.y < -eps) found += "case $index hors du coin haut-gauche"
            if (cell.width <= 0.0 || cell.height <= 0.0) found += "case $index sans surface"
            if (cell.x + cell.width > width + eps) found += "case $index déborde à droite"
            if (cell.y + cell.height > frame.height + eps) found += "case $index déborde en bas"
        }
        frame.cells.forEachIndexed { i, a ->
            frame.cells.drop(i + 1).forEachIndexed { offset, b ->
                val overlapsX = a.x < b.x + b.width - eps && b.x < a.x + a.width - eps
                val overlapsY = a.y < b.y + b.height - eps && b.y < a.y + a.height - eps
                if (overlapsX && overlapsY) found += "cases $i et ${i + 1 + offset} se recouvrent"
            }
        }
        val rightEdges = frame.cells.groupBy { it.y }.map { (_, row) -> row.maxOf { it.x + it.width } }
        rightEdges.forEach { edge -> if (abs(edge - width) > 1e-6) found += "une rangée ne remplit pas la largeur ($edge ≠ $width)" }
        if (frame.cells.size == 2) {
            val gap = frame.cells[1].x - (frame.cells[0].x + frame.cells[0].width)
            if (abs(gap - spacing) > 1e-6) found += "interstice $gap ≠ $spacing"
        }
        return found
    }
}
