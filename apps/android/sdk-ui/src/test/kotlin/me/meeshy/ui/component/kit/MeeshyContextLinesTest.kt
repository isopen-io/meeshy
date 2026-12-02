package me.meeshy.ui.component.kit

import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.ui.theme.MeeshyControlSize
import org.junit.Test

/**
 * K24 — MeeshyContextLines lu comme des LOIS : la recette, l'onde, la loi 13, la cible par débord, puis les gardes de
 * source (le verre par K01 seul, aucune couleur ni rayon en dur, aucun type du composer ni des appels). Les valeurs
 * viennent du fichier de vecteurs qu'écrit iOS (`docs/product/kit/K24-MeeshyContextLines.vectors.json`). Miroir de
 * `MeeshyContextLinesTests` (iOS) ; le rendu, les gestes et l'accessibilité vivent dans `MeeshyContextLinesBehaviorTest`.
 */
class MeeshyContextLinesTest {

    // region Recette et vecteurs

    @Test
    fun `la recette porte les valeurs des vecteurs`() {
        val recipe = vectors().getValue("recette").jsonObject

        assertThat(MeeshyContextLinesRecipe.BAR_COUNT).isEqualTo(recipe.int("barCount"))
        assertThat(MeeshyContextLinesRecipe.WAVE_FLOOR.toDouble()).isWithin(1e-6).of(recipe.double("waveFloor"))
        assertThat(MeeshyContextLinesRecipe.PRESSED_OPACITY.toDouble()).isWithin(1e-6).of(recipe.double("pressedOpacity"))
        assertThat(MeeshyContextLinesRecipe.HOVER_OPACITY.toDouble()).isWithin(1e-6).of(recipe.double("hoverOpacity"))
        assertThat(MeeshyContextLinesRecipe.LONG_PRESS_MILLIS).isEqualTo((recipe.double("longPressDelay") * 1000).toLong())
        assertThat(MeeshyContextLinesRecipe.FADE_WIDTH.value.toDouble()).isWithin(1e-6).of(recipe.double("fadeWidth"))
        assertThat(MeeshyContextLinesRecipe.MAX_TEXT_SCALE.toDouble()).isWithin(1e-6).of(recipe.double("maxTextScale"))
        assertThat(MeeshyContextLinesRecipe.CHIP_HEIGHT.value.toDouble()).isWithin(1e-6).of(recipe.double("chipHeight"))
        assertThat(MeeshyContextLinesRecipe.MIN_TARGET.value.toDouble()).isWithin(1e-6).of(recipe.double("minimumTarget"))
        assertThat(MeeshyContextLinesRecipe.WAVE_BAR_WIDTH.value.toDouble()).isWithin(1e-6).of(recipe.double("waveBarWidth"))
        assertThat(MeeshyContextLinesRecipe.WAVE_BAR_PITCH.value.toDouble()).isWithin(1e-6).of(recipe.double("waveBarPitch"))
        assertThat(MeeshyContextLinesRecipe.WAVE_HEIGHT.value.toDouble()).isWithin(1e-6).of(recipe.double("waveHeight"))
        assertThat(MeeshyContextLinesRecipe.TEXT_OPACITY.toDouble()).isWithin(1e-6).of(recipe.double("textOpacity"))
        assertThat(MeeshyContextLinesRecipe.WAVE_OPACITY.toDouble()).isWithin(1e-6).of(recipe.double("waveOpacity"))
        assertThat(MeeshyContextLinesRecipe.FADE_DURATION_MILLIS).isEqualTo((recipe.double("fadeDuration") * 1000).toInt())
    }

    @Test
    fun `les mesures viennent des jetons et de K02, jamais d'un chiffre de plus`() {
        assertThat(MeeshyContextLinesRecipe.CHIP_HEIGHT).isEqualTo(MeeshyControlSize.regular)
        assertThat(MeeshyContextLinesRecipe.MIN_TARGET).isEqualTo(MeeshyControlSize.tapTarget)
        assertThat(MeeshyContextLinesRecipe.DISABLED_OPACITY).isEqualTo(MeeshyGlassButtonRecipe.DISABLED_OPACITY)
        assertThat(MeeshyContextLinesRecipe.LONG_PRESS_MILLIS).isEqualTo(MeeshyGlassButtonRecipe.LONG_PRESS_MILLIS)
        assertThat(MeeshyContextLinesRecipe.LONG_PRESS_SLOP_DP).isEqualTo(MeeshyGlassButtonRecipe.LONG_PRESS_MAX_MOVEMENT_DP)
        assertThat(MeeshyContextLinesRecipe.FADE_WIDTH.value).isEqualTo(MeeshyChipRecipe.EDGE_FADE_DP)
    }

    @Test
    fun `chaque vecteur de la loi 13 rend la valeur attendue`() {
        val law = vectors().getValue("loi13").jsonObject
        law.rows("soundLineHasContent").forEach { row ->
            val levels = row["levels"]?.takeUnless { it is JsonNull }?.jsonArray?.map { number(it).toFloat() }
            assertWithMessage("soundLineHasContent $row")
                .that(MeeshyContextLinesRule.soundLineHasContent(row.string("title"), levels, row.stringOrNull("detail")))
                .isEqualTo(row.bool("attendu"))
        }
        law.rows("visibleReferences").forEach { row ->
            assertThat(MeeshyContextLinesRule.visibleReferences(row.strings("entree"))).isEqualTo(row.strings("attendu"))
        }
        law.rows("separatorCount").forEach { row ->
            val visible = List(row.int("visible")) { "#$it" }
            assertThat(MeeshyContextLinesRule.separatorCount(visible)).isEqualTo(row.int("attendu"))
        }
        law.rows("showsChevron").forEach { row ->
            assertWithMessage("showsChevron $row")
                .that(MeeshyContextLinesRule.showsChevron(row.bool("hasAction"), row["requested"]?.jsonPrimitive?.booleanOrNull))
                .isEqualTo(row.bool("attendu"))
        }
        law.rows("firesHaptic").forEach { row ->
            assertWithMessage("firesHaptic $row")
                .that(MeeshyContextLinesRule.firesHaptic(row.bool("hasAction"), haptic(row.string("haptic"))))
                .isEqualTo(row.bool("attendu"))
        }
        law.rows("showsChip").forEach { row ->
            assertWithMessage("showsChip $row")
                .that(MeeshyContextLinesRule.showsChip(row.string("title"), glyphPresent = row.stringOrNull("glyph") != null))
                .isEqualTo(row.bool("attendu"))
        }
        law.rows("chipValue").forEach { row ->
            assertThat(MeeshyContextLinesRule.chipValue(row.string("title"), row.stringOrNull("detail"))).isEqualTo(row.string("attendu"))
        }
        law.rows("chipDetailOpacity").forEach { row ->
            assertThat(MeeshyContextLinesRule.chipDetailOpacity(tone(row.string("tone"))).toDouble()).isWithin(1e-6).of(row.double("attendu"))
        }
        law.rows("lineOpacity").forEach { row ->
            assertThat(MeeshyContextLinesRule.lineOpacity(row.bool("isPressed"), row.bool("isHovered")).toDouble())
                .isWithin(1e-6).of(row.double("attendu"))
        }
    }

    @Test
    fun `la cible deborde du seul cote oppose au contenu, des deux pour la puce - vecteurs`() {
        vectors().getValue("cible").jsonArray.map { it.jsonObject }.forEach { row ->
            val height = row.double("height").toFloat()
            val hit = MeeshyContextLinesRule.hitRect(
                rect = Rect(left = 0f, top = 0f, right = 100f, bottom = height),
                edge = edge(row.string("edge")),
                minimum = MeeshyContextLinesRecipe.MIN_TARGET.value,
            )
            val expected = row.getValue("attendu").jsonObject
            assertWithMessage("cible $row").that(hit.top.toDouble()).isWithin(1e-3).of(expected.double("y"))
            assertWithMessage("cible $row").that(hit.height.toDouble()).isWithin(1e-3).of(expected.double("height"))
        }
    }

    // endregion

    // region Onde et ajustement

    @Test
    fun `sans releve il n'y a pas d'onde, un releve vide donne l'onde de repli bornee`() {
        assertThat(MeeshyContextWaveRule.bars(levels = null, count = 18)).isEmpty()
        val fallback = MeeshyContextWaveRule.bars(levels = emptyList(), count = 18)

        assertThat(fallback).hasSize(18)
        assertThat(fallback.all { it >= MeeshyContextLinesRecipe.WAVE_FLOOR && it <= 1.0 }).isTrue()
    }

    @Test
    fun `un releve est echantillonne a la largeur demandee, borne au plancher et a 1, NaN au plancher`() {
        val bars = MeeshyContextWaveRule.bars(levels = listOf(0f, 2f, Float.NaN), count = 6)

        assertThat(bars).hasSize(6)
        assertThat(bars.first()).isWithin(1e-6).of(MeeshyContextLinesRecipe.WAVE_FLOOR.toDouble())
        assertThat(bars[2]).isWithin(1e-6).of(1.0)
        assertThat(bars.last()).isWithin(1e-6).of(MeeshyContextLinesRecipe.WAVE_FLOOR.toDouble())
    }

    @Test
    fun `la puce ne garde que le disque quand le libelle ne tient pas, et pas d'estompe si tout tient`() {
        assertThat(MeeshyContextChipFit.showsTitle(titleWidth = 80.dp, available = 100.dp)).isTrue()
        assertThat(MeeshyContextChipFit.showsTitle(titleWidth = 120.dp, available = 100.dp)).isFalse()
        assertThat(MeeshyContextLinesRule.needsFade(contentWidth = 100.dp, available = 120.dp)).isFalse()
        assertThat(MeeshyContextLinesRule.needsFade(contentWidth = 130.dp, available = 120.dp)).isTrue()
    }

    // endregion

    // region Gardes de source

    @Test
    fun `le verre passe par K01 et par lui seul, jamais par une recette dessinee a la main`() {
        val code = sources().values.joinToString("\n")

        assertThat(code).contains("MeeshyGlass(")
        listOf("MeeshyGlassRecipe", "LiquidGlassRecipe", "BlurEffect", "Modifier.blur", ".blur(", "drawBehind").forEach {
            assertWithMessage("$it dans K24").that(code.contains(it)).isFalse()
        }
    }

    @Test
    fun `les vues n'ont ni couleur, ni rayon, ni mesure en dur`() {
        sources().filterKeys { it != LAWS }.forEach { (file, code) ->
            listOf("Color(0x", "Color.White", "Color.Black", "RoundedCornerShape(").forEach {
                assertWithMessage("$it dans $file").that(code.contains(it)).isFalse()
            }
            assertWithMessage("mesure littérale dans $file").that(LITERAL_MEASURE.containsMatchIn(code)).isFalse()
        }
    }

    @Test
    fun `le kit reste agnostique - aucun type du composer ni des appels, aucun magasin nomme`() {
        sources().forEach { (file, code) ->
            listOf("me.meeshy.feature", "Composer", "Call", "Store", "Repository", "ViewModel").forEach {
                assertWithMessage("$it dans $file").that(code.contains(it)).isFalse()
            }
        }
    }

    @Test
    fun `aucune region vivante - le chrono ne parle pas a chaque seconde hors du focus`() {
        assertThat(sources().values.joinToString("\n").contains("liveRegion")).isFalse()
    }

    // endregion

    // region Aides

    private fun haptic(name: String): MeeshyContextHaptic = when (name) {
        "light" -> MeeshyContextHaptic.Light
        "none" -> MeeshyContextHaptic.None
        else -> error("haptique inconnue : $name")
    }

    private fun tone(name: String): MeeshyGlassTone = when (name) {
        "deep" -> MeeshyGlassTone.Deep
        "onLight" -> MeeshyGlassTone.OnLight
        "plain" -> MeeshyGlassTone.Plain
        "theme" -> MeeshyGlassTone.Theme
        else -> error("ton inconnu : $name")
    }

    private fun edge(name: String): MeeshyContextHitEdge = when (name) {
        "top" -> MeeshyContextHitEdge.Top
        "bottom" -> MeeshyContextHitEdge.Bottom
        "vertical" -> MeeshyContextHitEdge.Vertical
        else -> error("bord inconnu : $name")
    }

    private fun JsonObject.rows(key: String): List<JsonObject> = getValue(key).jsonArray.map { it.jsonObject }

    private fun JsonObject.string(name: String): String = getValue(name).jsonPrimitive.content

    private fun JsonObject.stringOrNull(name: String): String? = this[name]?.takeUnless { it is JsonNull }?.jsonPrimitive?.contentOrNull

    private fun JsonObject.strings(name: String): List<String> = getValue(name).jsonArray.map { it.jsonPrimitive.content }

    private fun JsonObject.bool(name: String): Boolean = getValue(name).jsonPrimitive.booleanOrNull!!

    private fun JsonObject.int(name: String): Int = double(name).toInt()

    private fun JsonObject.double(name: String): Double = number(getValue(name))

    private fun number(element: JsonElement): Double = element.jsonPrimitive.doubleOrNull ?: error("nombre attendu : $element")

    private fun sources(): Map<String, String> = FILES.associateWith { file ->
        File(repositoryRoot(), "$KIT/$file").readLines()
            .filterNot { it.trim().startsWith("//") || it.trim().startsWith("*") || it.trim().startsWith("/*") }
            .joinToString("\n")
    }

    private fun repositoryRoot(): File {
        val start = File("").absoluteFile
        return generateSequence(start) { it.parentFile }
            .firstOrNull { File(it, VECTORS).isFile }
            ?: File(start, "../..").canonicalFile.also { check(File(it, VECTORS).isFile) { "dépôt introuvable depuis ${start.absolutePath}" } }
    }

    private fun vectors(): JsonObject = Json.parseToJsonElement(File(repositoryRoot(), VECTORS).readText()).jsonObject

    private companion object {
        const val VECTORS = "docs/product/kit/K24-MeeshyContextLines.vectors.json"
        const val KIT = "apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit"
        const val LAWS = "MeeshyContextLines.kt"
        val FILES = listOf(LAWS, "MeeshyContextLinesViews.kt", "MeeshyContextLinesRows.kt")

        /** Un nombre suivi de `.dp` ou `.sp` : une mesure écrite à la main, jamais un jeton. */
        val LITERAL_MEASURE = Regex("""\b\d+(\.\d+)?f?\.(dp|sp)\b""")
    }

    // endregion
}
