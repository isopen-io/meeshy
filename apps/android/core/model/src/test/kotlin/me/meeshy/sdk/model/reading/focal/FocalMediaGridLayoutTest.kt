package me.meeshy.sdk.model.reading.focal

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class FocalMediaGridLayoutTest {

    private val landscape = 4.0 / 3.0

    @Test
    fun `aucune piece ne donne aucun slot`() {
        assertThat(FocalMediaGridLayout.slots(emptyList())).isEmpty()
    }

    @Test
    fun `une piece seule n est pas une grille, le solo a ses lois`() {
        assertThat(FocalMediaGridLayout.slots(listOf(landscape))).isEmpty()
    }

    @Test
    fun `deux paysages se posent cote a cote a la hauteur de leur rapport, sans rognage`() {
        val slots = FocalMediaGridLayout.slots(listOf(landscape, landscape))
        assertThat(slots.map { it.width }).containsExactly(149f, 149f)
        assertThat(slots.map { it.height }).containsExactly(111.75f, 111.75f)
    }

    @Test
    fun `deux portraits montent a la hauteur de leur rapport, au lieu des 180 fixes d avant`() {
        val slots = FocalMediaGridLayout.slots(listOf(0.75, 0.75))
        assertThat(slots[0].height).isWithin(0.001f).of(198.666667f)
        assertThat(slots.map { it.height }.distinct()).hasSize(1)
    }

    @Test
    fun `une paire de panoramas touche le plancher de 0,3 fois la largeur`() {
        val slots = FocalMediaGridLayout.slots(listOf(1.8, 1.8))
        assertThat(slots.map { it.height }).containsExactly(90f, 90f)
    }

    @Test
    fun `trois pieces dressent un heros a 60 pour cent dont la hauteur suit son rapport`() {
        val slots = FocalMediaGridLayout.slots(listOf(0.75, landscape, landscape))
        assertThat(slots[0].width).isWithin(0.001f).of(178.8f)
        assertThat(slots[1].width).isWithin(0.001f).of(119.2f)
        assertThat(slots[2].width).isEqualTo(slots[1].width)
        assertThat(slots[0].height).isWithin(0.001f).of(238.4f)
        assertThat(slots[1].height).isWithin(0.001f).of(118.2f)
        assertThat(slots[2].height).isEqualTo(slots[1].height)
    }

    @Test
    fun `quatre pieces font deux rangees a la hauteur de leurs rapports, sans compteur`() {
        val slots = FocalMediaGridLayout.slots(List(4) { landscape })
        assertThat(slots).hasSize(4)
        assertThat(slots.map { it.width }).containsExactly(149f, 149f, 149f, 149f)
        assertThat(slots.map { it.height }).containsExactly(111.75f, 111.75f, 111.75f, 111.75f)
        assertThat(slots.map { it.overflowCount }).containsExactly(0, 0, 0, 0)
    }

    @Test
    fun `au-delà de quatre la dernière cellule porte le plus N`() {
        val slots = FocalMediaGridLayout.slots(List(9) { landscape })
        assertThat(slots).hasSize(4)
        assertThat(slots.last().overflowCount).isEqualTo(5)
        assertThat(slots.dropLast(1).all { it.overflowCount == 0 }).isTrue()
    }

    @Test
    fun `un rapport inconnu vaut 4 sur 3, aucune case n est carree ni a hauteur fixe`() {
        val slots = FocalMediaGridLayout.slots(listOf(null, null, null, null))
        assertThat(slots).isEqualTo(FocalMediaGridLayout.slots(List(4) { landscape }))
        assertThat(slots.none { it.width == it.height }).isTrue()
        assertThat(slots.map { it.height }).containsNoneOf(180f, 240f)
    }

    @Test
    fun `la largeur maximale s'applique et l'espacement est 2`() {
        assertThat(FocalMediaGridLayout.GRID_SPACING).isEqualTo(2f)
        assertThat(FocalMediaGridLayout.GRID_SPACING.toDouble()).isEqualTo(MediaGridLayout.SPACING)
        val slots = FocalMediaGridLayout.slots(listOf(landscape, landscape), maxWidth = 250f)
        assertThat(slots.sumOf { it.width.toDouble() } + FocalMediaGridLayout.GRID_SPACING).isWithin(0.001).of(250.0)
    }

    @Test
    fun `une vidéo seule suit son format`() {
        assertThat(FocalMediaGridLayout.soloVideoSlot(16f / 9f)).isEqualTo(FocalMediaSlot(300f, 169f))
    }

    @Test
    fun `une vidéo portrait est plafonnée à 1,6 fois la largeur`() {
        val slot = FocalMediaGridLayout.soloVideoSlot(9f / 16f)
        assertThat(slot.height).isEqualTo(480f)
        assertThat(slot.width).isEqualTo(270f)
    }

    @Test
    fun `un format inconnu retombe sur 16 9`() {
        assertThat(FocalMediaGridLayout.soloVideoSlot(null)).isEqualTo(FocalMediaGridLayout.soloVideoSlot(16f / 9f))
        assertThat(FocalMediaGridLayout.soloVideoSlot(0f)).isEqualTo(FocalMediaGridLayout.soloVideoSlot(16f / 9f))
    }

    @Test
    fun `la grille se réduit à la colonne sur un écran étroit`() {
        assertThat(FocalMediaGridLayout.gridWidth(null)).isEqualTo(300f)
        assertThat(FocalMediaGridLayout.gridWidth(390f)).isEqualTo(261f)
        assertThat(FocalMediaGridLayout.gridWidth(900f)).isEqualTo(300f)
        assertThat(FocalMediaGridLayout.gridWidth(50f)).isEqualTo(0f)
    }

    @Test
    fun `une case de demi-hauteur porte le petit disque lecture`() {
        assertThat(FocalMediaGridLayout.usesCompactPlayDisc(FocalMediaSlot(149f, 119f))).isTrue()
        assertThat(FocalMediaGridLayout.usesCompactPlayDisc(FocalMediaSlot(149f, 180f))).isFalse()
        assertThat(FocalMediaGridLayout.usesCompactPlayDisc(FocalMediaSlot(300f, 240f))).isFalse()
    }

    @Test
    fun `la case qui compte le reste ne porte aucun autre repère`() {
        assertThat(FocalMediaGridLayout.showsCellBadges(FocalMediaSlot(149f, 119f, overflowCount = 3))).isFalse()
        assertThat(FocalMediaGridLayout.showsCellBadges(FocalMediaSlot(149f, 119f))).isTrue()
    }

    @Test
    fun `une image paysage seule suit son ratio, la largeur pleine`() {
        assertThat(FocalMediaGridLayout.soloImageSlot(4000, 3000)).isEqualTo(FocalMediaSlot(300f, 225f))
    }

    @Test
    fun `une image portrait seule est plafonnee a 1,6 fois la largeur`() {
        assertThat(FocalMediaGridLayout.soloImageSlot(3000, 4000)).isEqualTo(FocalMediaSlot(300f, 400f))
        assertThat(FocalMediaGridLayout.soloImageSlot(1000, 4000)).isEqualTo(FocalMediaSlot(120f, 480f))
    }

    @Test
    fun `un panorama extreme garde un plancher de 80 sur la hauteur`() {
        assertThat(FocalMediaGridLayout.soloImageSlot(4000, 500)).isEqualTo(FocalMediaSlot(300f, 80f))
    }

    @Test
    fun `une image sans dimensions retombe sur 300 par 240`() {
        assertThat(FocalMediaGridLayout.soloImageSlot(null, null)).isEqualTo(FocalMediaSlot(300f, 240f))
        assertThat(FocalMediaGridLayout.soloImageSlot(0, 100)).isEqualTo(FocalMediaSlot(300f, 240f))
        assertThat(FocalMediaGridLayout.soloImageSlot(100, null)).isEqualTo(FocalMediaSlot(300f, 240f))
    }

    @Test
    fun `une image seule respecte une colonne etroite et un plancher borne par elle`() {
        assertThat(FocalMediaGridLayout.soloImageSlot(4000, 3000, maxWidth = 200f)).isEqualTo(FocalMediaSlot(200f, 150f))
        assertThat(FocalMediaGridLayout.soloImageSlot(1000, 4000, maxWidth = 50f).width).isEqualTo(50f)
        assertThat(FocalMediaGridLayout.soloImageSlot(null, null, maxWidth = 200f)).isEqualTo(FocalMediaSlot(200f, 240f))
    }
}
