package me.meeshy.ui.component.kit

import com.google.common.truth.Truth.assertThat
import java.util.Locale
import org.junit.Test

/** K09 — la recette de l'anneau (trait, rayon, pourcentage, chiffre, balayage) et ses vecteurs de parité iOS. */
class MeeshyProgressRingTest {

    private fun resolve(
        progress: Float? = 0.62f,
        diameter: Float = 44f,
        sweeps: Boolean = false,
        showsPercent: Boolean = true,
        hasCenter: Boolean = false,
        tone: MeeshyGlassTone? = null,
        reduceMotion: Boolean = false,
        increasedContrast: Boolean = false,
    ) = MeeshyProgressRingRecipe.resolve(
        progress = progress,
        diameter = diameter,
        sweeps = sweeps,
        showsPercent = showsPercent,
        hasCenter = hasCenter,
        tone = tone,
        reduceMotion = reduceMotion,
        increasedContrast = increasedContrast,
    )

    @Test
    fun `le trait de la fiche - 1,5 sous 22 dp puis diametre sur 11 borne de 3 a 6`() {
        val traits = listOf(14f, 22f, 32f, 40f, 44f, 76f, 102f).map { MeeshyProgressRingRecipe.strokeWidth(it) }
        assertThat(traits).containsExactly(1.5f, 3f, 3f, 4f, 4f, 6f, 6f).inOrder()
    }

    @Test
    fun `le rayon de l'arc suit le trait - diametre moins trait sur deux`() {
        val rayons = listOf(14f, 22f, 32f, 40f, 44f, 76f, 102f).map { resolve(diameter = it).radiusDp }
        assertThat(rayons).containsExactly(6.25f, 9.5f, 14.5f, 18f, 20f, 35f, 48f).inOrder()
    }

    @Test
    fun `le diametre est borne de 10 a 120 et un non-nombre vaut le plancher`() {
        assertThat(resolve(diameter = 5f).diameterDp).isEqualTo(10f)
        assertThat(resolve(diameter = 200f).diameterDp).isEqualTo(120f)
        assertThat(resolve(diameter = Float.NaN).diameterDp).isEqualTo(10f)
    }

    @Test
    fun `la fraction est bornee de 0 a 1 et un non-nombre vaut 0`() {
        assertThat(resolve(progress = 1.7f).fraction).isEqualTo(1f)
        assertThat(resolve(progress = -0.5f).fraction).isEqualTo(0f)
        assertThat(resolve(progress = Float.NaN).fraction).isEqualTo(0f)
    }

    @Test
    fun `le pourcentage est arrondi au plus proche - 62,5 donne 63`() {
        assertThat(resolve(progress = 0.62f).percent).isEqualTo(62)
        assertThat(resolve(progress = 0.625f).percent).isEqualTo(63)
        assertThat(resolve(progress = 1.7f).percent).isEqualTo(100)
        assertThat(resolve(progress = -0.5f).percent).isEqualTo(0)
    }

    @Test
    fun `le chiffre suit le diametre - signe et taille petite dès 40, micro sous 40, aucun sous 22`() {
        val grand = resolve(progress = 0.62f, diameter = 44f)
        assertThat(grand.digits).isEqualTo(62)
        assertThat(grand.showsSign).isTrue()
        assertThat(grand.digitSizeSp).isEqualTo(MeeshyProgressRingRecipe.SMALL_DIGIT_SP)

        val petit = resolve(progress = 0.6f, diameter = 22f)
        assertThat(petit.digits).isEqualTo(60)
        assertThat(petit.showsSign).isFalse()
        assertThat(petit.digitSizeSp).isEqualTo(MeeshyProgressRingRecipe.MICRO_DIGIT_SP)

        assertThat(resolve(progress = 0.6f, diameter = 14f).digits).isNull()
    }

    @Test
    fun `sans pourcentage demande ou avec un centre pose par l'hote, aucun chiffre`() {
        assertThat(resolve(showsPercent = false).digits).isNull()
        assertThat(resolve(hasCenter = true).digits).isNull()
    }

    @Test
    fun `une progression absente est indeterminee - balayage de 18 pour cent, sans chiffre, qui tourne`() {
        val indetermine = resolve(progress = null, diameter = 44f)
        assertThat(indetermine.isIndeterminate).isTrue()
        assertThat(indetermine.percent).isNull()
        assertThat(indetermine.digits).isNull()
        assertThat(indetermine.arcFraction).isEqualTo(0.18f)
        assertThat(indetermine.sweeps).isTrue()
        assertThat(indetermine.spins).isTrue()
    }

    @Test
    fun `un arc qui avance commence a un point a midi, jamais a zero`() {
        assertThat(resolve(progress = 0f).arcFraction).isEqualTo(0.001f)
        assertThat(resolve(progress = 0.5f).arcFraction).isEqualTo(0.5f)
    }

    @Test
    fun `sous reduire les animations le balayage reste immobile`() {
        assertThat(resolve(progress = null, reduceMotion = true).spins).isFalse()
        assertThat(resolve(progress = 0.4f, sweeps = true, reduceMotion = true).spins).isFalse()
        assertThat(resolve(progress = 0.4f, sweeps = true).spins).isTrue()
    }

    @Test
    fun `la piste est a 30 pour cent, 60 pour cent sous augmenter le contraste`() {
        assertThat(resolve().trackOpacity).isEqualTo(0.3f)
        assertThat(resolve(increasedContrast = true).trackOpacity).isEqualTo(0.6f)
    }

    @Test
    fun `l'encre vient du ton - le theme prend l'encre du theme, les autres l'encre du media`() {
        assertThat(resolve(tone = MeeshyGlassTone.Theme).ink).isEqualTo(MeeshyProgressRingInk.ThemeInk)
        assertThat(resolve(tone = MeeshyGlassTone.Plain).ink).isEqualTo(MeeshyProgressRingInk.OnMedia)
        assertThat(resolve(tone = null).ink).isEqualTo(MeeshyProgressRingInk.OnMedia)
    }

    @Test
    fun `la valeur dite - valueText d'abord, puis le pourcentage localise, puis en cours`() {
        assertThat(MeeshyProgressRingWords.spokenValue(62, "Prêt", "En cours", Locale.FRANCE)).isEqualTo("Prêt")
        assertThat(normalized(MeeshyProgressRingWords.spokenValue(62, null, "En cours", Locale.FRANCE))).isEqualTo("62 %")
        assertThat(normalized(MeeshyProgressRingWords.spokenValue(62, null, "In progress", Locale.US))).isEqualTo("62%")
        assertThat(MeeshyProgressRingWords.spokenValue(null, null, "En cours", Locale.FRANCE)).isEqualTo("En cours")
    }

    @Test
    fun `le chiffre localise - nombre seul en dessous de 40, pourcentage dès 40`() {
        assertThat(MeeshyProgressRingWords.digitsText(60, showsSign = false, locale = Locale.FRANCE)).isEqualTo("60")
        assertThat(normalized(MeeshyProgressRingWords.digitsText(62, showsSign = true, locale = Locale.FRANCE))).isEqualTo("62 %")
        assertThat(normalized(MeeshyProgressRingWords.digitsText(62, showsSign = true, locale = Locale.US))).isEqualTo("62%")
    }

    @Test
    fun `le decompte - la part qui reste, les minutes arrondies au-dessus, le continu et l'echu`() {
        val restant = MeeshyProgressRingCountdown.resolve(remainingSeconds = 2520.0, totalSeconds = 3600.0)
        assertThat(restant.fraction).isWithin(1e-6f).of(0.7f)
        assertThat(restant.remainingMinutes).isEqualTo(42)

        val continu = MeeshyProgressRingCountdown.resolve(remainingSeconds = null, totalSeconds = null)
        assertThat(continu.isContinuous).isTrue()
        assertThat(continu.fraction).isEqualTo(1f)

        val echu = MeeshyProgressRingCountdown.resolve(remainingSeconds = -10.0, totalSeconds = 3600.0)
        assertThat(echu.isOver).isTrue()
        assertThat(echu.fraction).isEqualTo(0f)

        val sansTotal = MeeshyProgressRingCountdown.resolve(remainingSeconds = 5000.0, totalSeconds = null)
        assertThat(sansTotal.fraction).isEqualTo(1f)
    }

    private fun normalized(text: String) = text.replace(' ', ' ').replace(' ', ' ')
}
