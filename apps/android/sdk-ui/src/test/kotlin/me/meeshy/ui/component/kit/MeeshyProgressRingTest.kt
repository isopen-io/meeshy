package me.meeshy.ui.component.kit

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import java.util.Locale
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.float
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import org.junit.Test

/**
 * K09 — la recette de l'anneau (trait, rayon, pourcentage, chiffre, balayage), lue sur les vecteurs partagés
 * (`docs/product/kit/K09-MeeshyProgressRing.vectors.json`), son contraste calculé sur les jetons et la garde de source.
 * Miroir de `MeeshyProgressRingTests` (iOS). Le comportement rendu vit dans `MeeshyProgressRingBehaviorTest`.
 */
class MeeshyProgressRingTest {

    private val vectors: JsonObject by lazy {
        val file = generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "docs/product/kit/K09-MeeshyProgressRing.vectors.json") }
            .first { it.exists() }
        Json.parseToJsonElement(file.readText()).jsonObject
    }

    private fun JsonObject.rowsOf(key: String): List<JsonObject> = getValue(key).jsonArray.map { it.jsonObject }

    private fun JsonObject.floatOrNull(key: String): Float? =
        get(key)?.takeUnless { it is JsonNull }?.jsonPrimitive?.float

    private fun JsonObject.intOrNull(key: String): Int? =
        get(key)?.takeUnless { it is JsonNull }?.jsonPrimitive?.int

    private fun JsonObject.flag(key: String): Boolean = get(key)?.jsonPrimitive?.content == "true"

    private fun JsonObject.text(key: String): String = getValue(key).jsonPrimitive.content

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

    // region Les vecteurs partagés

    @Test
    fun `vecteurs - trait et rayon`() {
        vectors.rowsOf("trait").forEach { row ->
            val diameter = row.getValue("diametre").jsonPrimitive.float
            val values = resolve(diameter = diameter)
            assertWithMessage("trait à $diameter").that(values.strokeDp).isEqualTo(row.getValue("trait").jsonPrimitive.float)
            assertWithMessage("rayon à $diameter").that(values.radiusDp).isEqualTo(row.getValue("rayon").jsonPrimitive.float)
        }
    }

    @Test
    fun `vecteurs - pourcentage, chiffre, signe, taille et balayage`() {
        vectors.rowsOf("pourcentage").forEach { row ->
            val progress = row.floatOrNull("progres")
            val diameter = row.getValue("diametre").jsonPrimitive.float
            val values = resolve(progress = progress, diameter = diameter)
            val case = "progrès $progress à $diameter"
            assertWithMessage("pourcentage, $case").that(values.percent).isEqualTo(row.intOrNull("pourcentage"))
            assertWithMessage("chiffre, $case").that(values.digits).isEqualTo(row.intOrNull("chiffre"))
            assertWithMessage("signe, $case").that(values.showsSign).isEqualTo(row.flag("signe"))
            val size = when (row["chiffreTaille"]?.jsonPrimitive?.content) {
                "small" -> MeeshyProgressRingRecipe.SMALL_DIGIT_SP
                "micro" -> MeeshyProgressRingRecipe.MICRO_DIGIT_SP
                else -> null
            }
            assertWithMessage("taille, $case").that(values.digitSizeSp).isEqualTo(size)
            if (row.flag("balayage")) assertWithMessage("balayage, $case").that(values.sweeps).isTrue()
        }
    }

    @Test
    fun `vecteurs - un centre pose retire le chiffre, la valeur dite reste le pourcentage`() {
        vectors.rowsOf("centre").forEach { row ->
            val values = resolve(progress = row.floatOrNull("progres"), hasCenter = row.flag("centre"))
            assertThat(values.digits).isEqualTo(row.intOrNull("chiffre"))
            val spoken = MeeshyProgressRingWords.spokenValue(values.percent, null, "En cours", Locale.FRANCE)
            assertThat(normalized(spoken)).isEqualTo(row.text("valeurDite"))
        }
    }

    @Test
    fun `vecteurs - plancher de l'arc, balayage, durees et opacites`() {
        vectors.rowsOf("arc").forEach { row ->
            assertThat(resolve(progress = row.floatOrNull("progres")).arcFraction)
                .isEqualTo(row.getValue("arcPlancher").jsonPrimitive.float)
        }
        val sweep = vectors.getValue("balayage").jsonObject
        assertThat(MeeshyProgressRingRecipe.SWEEP_FRACTION).isEqualTo(sweep.getValue("fraction").jsonPrimitive.float)
        assertThat(MeeshyProgressRingRecipe.SWEEP_DURATION_MILLIS)
            .isEqualTo((sweep.getValue("dureeSecondes").jsonPrimitive.double * 1_000).toInt())
        assertThat(MeeshyProgressRingRecipe.TRANSITION_DURATION_MILLIS)
            .isEqualTo((sweep.getValue("transitionSecondes").jsonPrimitive.double * 1_000).toInt())
        val opacities = vectors.getValue("opacites").jsonObject
        assertThat(MeeshyProgressRingRecipe.TRACK_OPACITY).isEqualTo(opacities.getValue("piste").jsonPrimitive.float)
        assertThat(MeeshyProgressRingRecipe.TRACK_OPACITY_HIGH_CONTRAST)
            .isEqualTo(opacities.getValue("pisteContrasteAccru").jsonPrimitive.float)
    }

    @Test
    fun `vecteurs - l'encre de chaque ton`() {
        vectors.rowsOf("encre").forEach { row ->
            val tone = MeeshyGlassTone.entries.first { it.name.equals(row.text("ton"), ignoreCase = true) }
            val expected = MeeshyProgressRingInk.entries.first { it.name.equals(row.text("encre"), ignoreCase = true) }
            assertWithMessage("encre du ton $tone").that(resolve(tone = tone).ink).isEqualTo(expected)
        }
    }

    @Test
    fun `vecteurs - le chiffre affiche et la valeur dite, dans la langue du lecteur`() {
        vectors.rowsOf("chiffreAffiche").forEach { row ->
            val text = MeeshyProgressRingWords.digitsText(
                digits = row.getValue("chiffre").jsonPrimitive.int,
                showsSign = row.flag("signe"),
                locale = Locale.forLanguageTag(row.text("langue")),
            )
            assertThat(normalized(text)).isEqualTo(row.text("texte"))
        }
        vectors.rowsOf("valeursDites").filter { it.intOrNull("pourcentage") != null && it["texte"] != null }.forEach { row ->
            val spoken = MeeshyProgressRingWords.spokenValue(
                percent = row.getValue("pourcentage").jsonPrimitive.int,
                valueText = null,
                busyWord = "",
                locale = Locale.forLanguageTag(row.text("langue")),
            )
            assertThat(normalized(spoken)).isEqualTo(row.text("texte"))
        }
    }

    @Test
    fun `vecteurs - le decompte, sa part, ses minutes et sa valeur dite en francais`() {
        assertThat(MeeshyProgressRingCountdown.DIAMETER_DP).isEqualTo(vectors.getValue("decompteDiametre").jsonPrimitive.float)
        vectors.rowsOf("decompte").forEach { row ->
            val remaining = row.get("reste")?.takeUnless { it is JsonNull }?.jsonPrimitive?.double
            val total = row.get("total")?.takeUnless { it is JsonNull }?.jsonPrimitive?.double
            val countdown = MeeshyProgressRingCountdown.resolve(remaining, total)
            val case = "reste $remaining sur $total"
            assertWithMessage("part, $case").that(countdown.fraction).isWithin(1e-6f).of(row.getValue("fraction").jsonPrimitive.float)
            assertWithMessage("minutes, $case").that(countdown.remainingMinutes).isEqualTo(row.intOrNull("minutes"))
            assertWithMessage("continu, $case").that(countdown.isContinuous).isEqualTo(row.flag("continu"))
            assertWithMessage("échu, $case").that(countdown.isOver).isEqualTo(row.flag("echu"))
        }
        vectors.rowsOf("decompteValeursDites").forEach { row ->
            val remaining = row.get("reste")?.takeUnless { it is JsonNull }?.jsonPrimitive?.double
            val total = remaining?.let { it + 1_800.0 }
            val value = MeeshyProgressRingWords.countdownValue(
                MeeshyProgressRingCountdown.resolve(remaining, total),
                FRENCH_COUNTDOWN,
                Locale.FRANCE,
            )
            assertThat(value).isEqualTo(row.text("texte"))
        }
    }

    // endregion

    // region Le contraste, calculé sur les jetons

    @Test
    fun `l'encre du media tient 3 pour 1 contre le fond de marque et contre le disque d'ombre sur une image blanche`() {
        val ink = MeeshyMediaChromeColors.OnMedia
        assertThat(MeeshyProgressRingRecipe.worstContrast(ink, MeeshyPalette.BrandGradient))
            .isAtLeast(MeeshyProgressRingRecipe.ARC_MIN_CONTRAST)
        assertThat(MeeshyProgressRingRecipe.scrimContrast(ink)).isAtLeast(MeeshyProgressRingRecipe.ARC_MIN_CONTRAST)
        assertThat(MeeshyProgressRingRecipe.worstContrast(ink, emptyList())).isEqualTo(0.0)
    }

    // endregion

    // region La garde de source

    @Test
    fun `les sources de K09 ne portent ni verre, ni couleur, ni mesure en dur, ni geste`() {
        val folder = generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit") }
            .first { it.exists() }
        val sources = listOf("MeeshyProgressRing.kt", "MeeshyProgressRingRecipe.kt").associateWith { File(folder, it).readText() }
        val forbidden = listOf(
            "Color(0x", "MeeshyGlassSurface", "meeshyGlass", "LiquidGlass", "ThemeManager",
            "clickable", "pointerInput", "CircularProgressIndicator", "LinearProgressIndicator",
        )
        sources.forEach { (name, source) ->
            forbidden.forEach { assertWithMessage("$name contient $it").that(source).doesNotContain(it) }
        }
        assertThat(Regex("""\b\d+(\.\d+)?\.(sp|dp)\b""").containsMatchIn(sources.getValue("MeeshyProgressRing.kt"))).isFalse()
    }

    // endregion

    private fun normalized(text: String) = text.replace('\u00A0', ' ').replace('\u202F', ' ')

    private companion object {
        val FRENCH_COUNTDOWN = MeeshyProgressRingCountdownWords(
            continuous = "en continu",
            over = "terminé",
            minutesFormat = "reste %1${'$'}d min",
            hoursFormat = "reste %1${'$'}d h %2${'$'}02d",
        )
    }
}
