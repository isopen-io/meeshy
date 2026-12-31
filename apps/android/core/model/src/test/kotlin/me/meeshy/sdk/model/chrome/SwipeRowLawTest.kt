package me.meeshy.sdk.model.chrome

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class SwipeRowLawTest {
    private val w = SwipeRowLaw.ACTION_WIDTH_DP

    @Test
    fun `un cote ne porte jamais plus de trois actions`() {
        assertThat(SwipeRowLaw.capped(listOf(1, 2, 3, 4, 5))).containsExactly(1, 2, 3).inOrder()
        assertThat(SwipeRowLaw.capped(listOf(1))).containsExactly(1)
    }

    @Test
    fun `sous la zone d'action le decalage suit le doigt`() {
        assertThat(SwipeRowLaw.effectiveOffset(0f, 100f, 2 * w, 0f)).isEqualTo(100f)
        assertThat(SwipeRowLaw.effectiveOffset(0f, -50f, 0f, 2 * w)).isEqualTo(-50f)
    }

    @Test
    fun `passe les boutons la ligne cede de moins en moins, jamais plus que la limite`() {
        val steps = listOf(0f, 50f, 100f, 200f, 300f).map { SwipeRowLaw.effectiveOffset(0f, w + it, w, 0f) - w }
        assertThat(steps.first()).isEqualTo(0f)
        assertThat(steps).isInStrictOrder()
        assertThat(steps[1]).isGreaterThan(steps[2] - steps[1])
        assertThat(SwipeRowLaw.effectiveOffset(0f, -5_000f, 0f, w)).isGreaterThan(-(w + SwipeRowLaw.STRETCH_LIMIT_DP))
    }

    @Test
    fun `un cote sans action resiste des le premier point`() {
        assertThat(SwipeRowLaw.effectiveOffset(0f, 60f, 0f, w)).isLessThan(15f)
        assertThat(SwipeRowLaw.effectiveOffset(0f, -60f, w, 0f)).isGreaterThan(-15f)
    }

    @Test
    fun `fermee la ligne s'ouvre au dela de 35 pour cent de la zone`() {
        val lw = 3 * w
        assertThat(SwipeRowLaw.resolveRelease(0f, lw * 0.36f, 0f, lw, 0f)).isEqualTo(lw)
        assertThat(SwipeRowLaw.resolveRelease(0f, lw * 0.34f, 0f, lw, 0f)).isEqualTo(0f)
    }

    @Test
    fun `un jet rapide ouvre meme sous le seuil`() {
        assertThat(SwipeRowLaw.resolveRelease(0f, 30f, 600f, 3 * w, 0f)).isEqualTo(3 * w)
        assertThat(SwipeRowLaw.resolveRelease(0f, -30f, -600f, 0f, 2 * w)).isEqualTo(-2 * w)
        assertThat(SwipeRowLaw.resolveRelease(0f, 10f, 600f, 3 * w, 0f)).isEqualTo(0f)
    }

    @Test
    fun `un cote sans action ne s'ouvre jamais`() {
        assertThat(SwipeRowLaw.resolveRelease(0f, 200f, 900f, 0f, w)).isEqualTo(0f)
        assertThat(SwipeRowLaw.resolveRelease(0f, -200f, -900f, w, 0f)).isEqualTo(0f)
    }

    @Test
    fun `ouverte la ligne reste ouverte sauf geste inverse franc`() {
        val lw = 2 * w
        assertThat(SwipeRowLaw.resolveRelease(lw, -5f, 0f, lw, 0f)).isEqualTo(lw)
        assertThat(SwipeRowLaw.resolveRelease(lw, -lw * 0.4f, 0f, lw, 0f)).isEqualTo(0f)
        assertThat(SwipeRowLaw.resolveRelease(lw, -15f, -600f, lw, 0f)).isEqualTo(0f)
        val tw = 2 * w
        assertThat(SwipeRowLaw.resolveRelease(-tw, tw * 0.4f, 0f, 0f, tw)).isEqualTo(0f)
        assertThat(SwipeRowLaw.resolveRelease(-tw, 5f, 0f, 0f, tw)).isEqualTo(-tw)
    }

    @Test
    fun `la cellule grandit de 0,4 a 1 et apparait vite`() {
        assertThat(SwipeRowLaw.cellScale(0f)).isWithin(0.0001f).of(0.4f)
        assertThat(SwipeRowLaw.cellScale(1f)).isWithin(0.0001f).of(1f)
        assertThat(SwipeRowLaw.cellOpacity(0.2f)).isWithin(0.0001f).of(0.5f)
        assertThat(SwipeRowLaw.cellOpacity(0.9f)).isEqualTo(1f)
    }

    @Test
    fun `la progression d'une cellule se mesure depuis son rang`() {
        assertThat(SwipeRowLaw.cellProgress(reveal = w * 1.5f, index = 0)).isEqualTo(1f)
        assertThat(SwipeRowLaw.cellProgress(reveal = w * 1.5f, index = 1)).isWithin(0.0001f).of(0.5f)
        assertThat(SwipeRowLaw.cellProgress(reveal = w * 1.5f, index = 2)).isEqualTo(0f)
    }

    @Test
    fun `le balayage complet s'arme a la moitie de la ligne, jamais trop pres des boutons ni au dela du plafond`() {
        assertThat(SwipeRowLaw.fullSwipeDistance(2 * w, 440f)).isEqualTo(220f)
        assertThat(SwipeRowLaw.fullSwipeDistance(2 * w, 320f)).isEqualTo(208f)
        assertThat(SwipeRowLaw.fullSwipeDistance(w, 1000f)).isEqualTo(280f)
    }

    @Test
    fun `le bord balaye s'arme au seuil, se desarme en deca, et un cote sans action jamais`() {
        assertThat(SwipeRowLaw.armedEdge(-220f, w, 2 * w, 440f)).isEqualTo(SwipeRowEdge.TRAILING)
        assertThat(SwipeRowLaw.armedEdge(220f, w, 2 * w, 440f)).isEqualTo(SwipeRowEdge.LEADING)
        assertThat(SwipeRowLaw.armedEdge(-219f, w, 2 * w, 440f)).isNull()
        assertThat(SwipeRowLaw.armedEdge(900f, 0f, 2 * w, 440f)).isNull()
    }

    @Test
    fun `quand le balayage complet s'arme, la ligne a a peine depasse ses boutons`() {
        val finger = SwipeRowLaw.fullSwipeDistance(w, 390f)
        assertThat(SwipeRowLaw.armedEdge(finger, w, 0f, 390f)).isEqualTo(SwipeRowEdge.LEADING)
        assertThat(SwipeRowLaw.effectiveOffset(0f, finger, w, 0f) - w).isLessThan(25f)
    }

    @Test
    fun `seule l'action du bord s'etire, et armee elle prend tout`() {
        assertThat(SwipeRowLaw.cellWidth(0, 2, reveal = 192f, collapse = 0f)).isEqualTo(116f)
        assertThat(SwipeRowLaw.cellWidth(1, 2, reveal = 192f, collapse = 0f)).isEqualTo(w)
        assertThat(SwipeRowLaw.cellWidth(0, 2, reveal = 230f, collapse = 1f)).isEqualTo(230f)
        assertThat(SwipeRowLaw.cellWidth(1, 2, reveal = 230f, collapse = 1f)).isEqualTo(0f)
    }

    @Test
    fun `un toucher hors du cadre ouvert ferme, dedans non, cadre inconnu ferme`() {
        val frame = SwipeRowFrame(0f, 100f, 400f, 180f)
        assertThat(SwipeRowLaw.closesOpenRow(200f, 140f, frame)).isFalse()
        assertThat(SwipeRowLaw.closesOpenRow(200f, 300f, frame)).isTrue()
        assertThat(SwipeRowLaw.closesOpenRow(200f, 140f, null)).isTrue()
    }
}
