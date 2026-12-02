package me.meeshy.ui.component.kit

import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * K24 — MeeshyContextLines, miroir de `MeeshyContextLinesTests` (iOS) : lois pures, recette et vecteurs. Les composables
 * se voient dans les instantanés ; ici, seul ce qui se décide sans écran.
 */
class MeeshyContextLinesTest {

    @Test
    fun `la recette porte les jetons de la planche`() {
        assertThat(MeeshyContextLinesRecipe.BAR_COUNT).isEqualTo(18)
        assertThat(MeeshyContextLinesRecipe.WAVE_FLOOR).isWithin(1e-6f).of(2f / 12f)
        assertThat(MeeshyContextLinesRecipe.TEXT_OPACITY).isWithin(1e-6f).of(0.85f)
        assertThat(MeeshyContextLinesRecipe.PRESSED_OPACITY).isWithin(1e-6f).of(0.7f)
        assertThat(MeeshyContextLinesRecipe.HOVER_OPACITY).isWithin(1e-6f).of(0.85f)
        assertThat(MeeshyContextLinesRecipe.FADE_WIDTH).isEqualTo(44.dp)
        assertThat(MeeshyContextLinesRecipe.FADE_DURATION_MILLIS).isEqualTo(200)
        assertThat(MeeshyContextLinesRecipe.MAX_TEXT_SCALE).isWithin(1e-6f).of(1.5f)
        assertThat(MeeshyContextLinesRecipe.MIN_TARGET).isEqualTo(44.dp)
    }

    @Test
    fun `sans relevé il n'y a pas d'onde`() {
        assertThat(MeeshyContextWaveRule.bars(levels = null, count = 18)).isEmpty()
    }

    @Test
    fun `un relevé vide donne l'onde de repli, bornée au plancher et à 1`() {
        val bars = MeeshyContextWaveRule.bars(levels = emptyList(), count = 18)

        assertThat(bars).hasSize(18)
        assertThat(bars.all { it >= MeeshyContextLinesRecipe.WAVE_FLOOR && it <= 1.0 }).isTrue()
    }

    @Test
    fun `un relevé est échantillonné à la largeur demandée et borné`() {
        val bars = MeeshyContextWaveRule.bars(levels = listOf(0f, 2f, 0.5f), count = 6)

        assertThat(bars).hasSize(6)
        assertThat(bars.first()).isWithin(1e-6).of(MeeshyContextLinesRecipe.WAVE_FLOOR.toDouble())
        assertThat(bars[2]).isWithin(1e-6).of(1.0)
    }

    @Test
    fun `une ligne de son sans titre, sans onde et sans detail ne s'affiche pas`() {
        assertThat(MeeshyContextLinesRule.soundLineHasContent(title = "  ", levels = null, detail = null)).isFalse()
        assertThat(MeeshyContextLinesRule.soundLineHasContent(title = "Titre", levels = null, detail = null)).isTrue()
    }

    @Test
    fun `les references vides ou blanches disparaissent et ne separent pas`() {
        val visible = MeeshyContextLinesRule.visibleReferences(listOf(" ", "#paris", "", "Avec @ana"))

        assertThat(visible).containsExactly("#paris", "Avec @ana").inOrder()
        assertThat(MeeshyContextLinesRule.separatorCount(visible)).isEqualTo(1)
        assertThat(MeeshyContextLinesRule.referenceLineHasContent(listOf(" "))).isFalse()
    }

    @Test
    fun `un chevron n'existe qu'avec une action`() {
        assertThat(MeeshyContextLinesRule.showsChevron(hasAction = false, requested = true)).isFalse()
        assertThat(MeeshyContextLinesRule.showsChevron(hasAction = true, requested = null)).isTrue()
        assertThat(MeeshyContextLinesRule.showsChevron(hasAction = true, requested = false)).isFalse()
    }

    @Test
    fun `l'haptique ne part que pour une action et une valeur light`() {
        assertThat(MeeshyContextLinesRule.firesHaptic(hasAction = true, haptic = MeeshyContextHaptic.Light)).isTrue()
        assertThat(MeeshyContextLinesRule.firesHaptic(hasAction = true, haptic = MeeshyContextHaptic.None)).isFalse()
        assertThat(MeeshyContextLinesRule.firesHaptic(hasAction = false, haptic = MeeshyContextHaptic.Light)).isFalse()
    }

    @Test
    fun `la valeur dite de la puce porte le titre puis le detail, jamais le nom`() {
        assertThat(MeeshyContextLinesRule.chipValue(title = "Amis", detail = "3 personnes")).isEqualTo("Amis, 3 personnes")
        assertThat(MeeshyContextLinesRule.chipValue(title = "Amis", detail = " ")).isEqualTo("Amis")
    }

    @Test
    fun `le detail de la puce en onLight prend l'encre pleine`() {
        assertThat(MeeshyContextLinesRule.chipDetailOpacity(MeeshyGlassTone.OnLight)).isEqualTo(1f)
        assertThat(MeeshyContextLinesRule.chipDetailOpacity(MeeshyGlassTone.Deep))
            .isWithin(1e-6f).of(MeeshyContextLinesRecipe.TEXT_OPACITY)
    }

    @Test
    fun `une ligne pressee passe a 70 pour cent, survolee a 85, sans echelle`() {
        assertThat(MeeshyContextLinesRule.lineOpacity(isPressed = true, isHovered = true))
            .isWithin(1e-6f).of(MeeshyContextLinesRecipe.PRESSED_OPACITY)
        assertThat(MeeshyContextLinesRule.lineOpacity(isPressed = false, isHovered = true))
            .isWithin(1e-6f).of(MeeshyContextLinesRecipe.HOVER_OPACITY)
        assertThat(MeeshyContextLinesRule.lineOpacity(isPressed = false, isHovered = false)).isEqualTo(1f)
    }

    @Test
    fun `pas d'estompe si tout tient`() {
        assertThat(MeeshyContextLinesRule.needsFade(contentWidth = 100.dp, available = 120.dp)).isFalse()
        assertThat(MeeshyContextLinesRule.needsFade(contentWidth = 130.dp, available = 120.dp)).isTrue()
    }

    @Test
    fun `la puce ne garde que le disque quand le libelle ne tient pas`() {
        assertThat(MeeshyContextChipFit.showsTitle(titleWidth = 80.dp, available = 100.dp)).isTrue()
        assertThat(MeeshyContextChipFit.showsTitle(titleWidth = 120.dp, available = 100.dp)).isFalse()
    }

    @Test
    fun `la cible d'une ligne de son deborde vers le haut, celle des references vers le bas`() {
        val rect = Rect(left = 0f, top = 100f, right = 200f, bottom = 112f)

        val top = MeeshyContextLinesRule.hitRect(rect, MeeshyContextHitEdge.Top, minimum = 44f)
        val bottom = MeeshyContextLinesRule.hitRect(rect, MeeshyContextHitEdge.Bottom, minimum = 44f)

        assertThat(top.height).isWithin(1e-3f).of(44f)
        assertThat(top.bottom).isWithin(1e-3f).of(112f)
        assertThat(bottom.top).isWithin(1e-3f).of(100f)
        assertThat(bottom.height).isWithin(1e-3f).of(44f)
    }
}
