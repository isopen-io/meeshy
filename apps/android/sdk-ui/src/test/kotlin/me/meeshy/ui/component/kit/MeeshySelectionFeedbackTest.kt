package me.meeshy.ui.component.kit

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette
import org.junit.Test
import kotlin.math.abs
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

/**
 * K23 — le halo de sélection et les repères d'aimantation, lus comme des VALEURS : les repères, les tics, la source.
 * Miroir de `MeeshySelectionFeedbackTests` (iOS), et même fichier de vecteurs
 * (`docs/product/kit/K23-MeeshySelectionFeedback.vectors.json`).
 */
class MeeshySelectionFeedbackTest {

    private val SOURCES = listOf(
        "MeeshySelectionFeedback.kt", "MeeshySelectionFeedbackRecipe.kt", "MeeshySnapGuides.kt", "MeeshySnapGuidesRule.kt",
    )

    @Test
    fun `ce qui se peint suit les vecteurs, hors bornes et doublons ignores, candidate masquee sous l'engagee`() {
        rows("lignes").forEach { row ->
            val name = row.text("nom")
            val plan = MeeshySnapGuidesRule.plan(isActive = true, engaged = lines(row.getValue("engagees")), candidates = lines(row.getValue("candidates")))
            assertThat(plan).isNotNull()
            val size = row.getValue("taille").jsonArray.map { it.jsonPrimitive.double.toFloat() }
            val expected = row.getValue("attendu").jsonObject
            assertPoints(name, plan!!.engaged, size, expected.getValue("engagees").jsonObject)
            assertPoints(name, plan.candidates, size, expected.getValue("candidates").jsonObject)
        }
    }

    @Test
    fun `inactif rien ne se peint`() {
        val lines = MeeshySnapLines(vertical = listOf(0.5f), horizontal = listOf(0.25f))
        assertThat(MeeshySnapGuidesRule.plan(isActive = false, engaged = lines, candidates = lines)).isNull()
        assertThat(MeeshySnapGuidesRule.plan(isActive = true, engaged = MeeshySnapLines.None, candidates = MeeshySnapLines.None)?.isEmpty).isTrue()
    }

    @Test
    fun `un tic light par nouvelle ligne, jamais en continu, jamais a la sortie, aucun avec none`() {
        rows("sequences").forEach { row ->
            val haptic = if (row.text("haptique") == "none") MeeshySnapHaptic.None else MeeshySnapHaptic.Light
            var previous = MeeshySnapLines.None
            row.getValue("etapes").jsonArray.map { it.jsonObject }.forEach { step ->
                val next = lines(step.getValue("engagees"))
                var played = 0
                MeeshySnapGuidesRule.perform(previous, next, haptic) { played += 1 }
                assertWithMessage("${row.text("nom")} : $step").that(played).isEqualTo(step.getValue("attendu").jsonPrimitive.int)
                previous = next
            }
        }
    }


    @Test
    fun `le halo suit les vecteurs, encre par ton, lueurs par contraste, rayons divises par l'echelle`() {
        rows("halo").forEach { row ->
            val name = row.text("nom")
            val tone = when (row.text("ton")) {
                "deep" -> MeeshyGlassTone.Deep
                "plain" -> MeeshyGlassTone.Plain
                "theme" -> MeeshyGlassTone.Theme
                else -> MeeshyGlassTone.OnLight
            }
            val recipe = MeeshySelectionFeedbackRecipe.halo(tone, isIncreasedContrast = row.text("contraste") == "accru", scale = row.getValue("echelle").jsonPrimitive.double.toFloat())
            assertWithMessage(name).that(recipe.ink.name.lowercase()).isEqualTo(row.text("encre").lowercase())
            val expected = row.getValue("couches").jsonArray.map { pair -> pair.jsonArray.map { it.jsonPrimitive.double } }
            assertWithMessage(name).that(recipe.layers.size).isEqualTo(expected.size)
            recipe.layers.zip(expected).forEach { (layer, pair) ->
                assertWithMessage(name).that(abs(layer.radius - pair[0]) < 1e-5 && abs(layer.opacity - pair[1]) < 1e-5).isTrue()
            }
        }
    }

    @Test
    fun `l'encre du halo est sombre sur une scene claire, blanche partout ailleurs`() {
        MeeshyGlassTone.entries.forEach { tone ->
            val ink = MeeshySelectionFeedbackRecipe.halo(tone, isIncreasedContrast = false, scale = 1f).ink
            assertThat(ink).isEqualTo(if (tone == MeeshyGlassTone.OnLight) MeeshySelectionHaloInk.MediaBackdrop else MeeshySelectionHaloInk.OnMedia)
        }
        assertThat(MeeshySelectionHaloInk.OnMedia.color).isEqualTo(MeeshyMediaChromeColors.OnMedia)
        assertThat(MeeshySelectionHaloInk.MediaBackdrop.color).isEqualTo(MeeshyMediaChromeColors.MediaBackdrop)
    }

    @Test
    fun `le fondu du halo seul, 150 ms a l'apparition, 100 ms au retrait, aucun sous reduire les animations`() {
        val fade = vectors().getValue("recette").jsonObject.getValue("fondu").jsonObject
        assertThat(MeeshySelectionFeedbackRecipe.HALO_FADE_IN_MILLIS).isEqualTo((fade.getValue("apparition").jsonPrimitive.double * 1000).toInt())
        assertThat(MeeshySelectionFeedbackRecipe.HALO_FADE_OUT_MILLIS).isEqualTo((fade.getValue("retrait").jsonPrimitive.double * 1000).toInt())
        assertThat(MeeshySelectionFeedbackRecipe.fadeMillis(appearing = true, reduceMotion = false)).isEqualTo(150)
        assertThat(MeeshySelectionFeedbackRecipe.fadeMillis(appearing = false, reduceMotion = false)).isEqualTo(100)
        assertThat(MeeshySelectionFeedbackRecipe.fadeMillis(appearing = true, reduceMotion = true)).isEqualTo(0)
        assertThat(MeeshySelectionFeedbackRecipe.fadeMillis(appearing = false, reduceMotion = true)).isEqualTo(0)
    }

    @Test
    fun `non choisi rien ne se peint, aucune lueur et aucune couche de boite`() {
        val recipe = MeeshySelectionFeedbackRecipe.halo(MeeshyGlassTone.Deep, isIncreasedContrast = false, scale = 1f)
        listOf(MeeshySelectionHaloShape.Content, MeeshySelectionHaloShape.Rounded(12.dp)).forEach { shape ->
            val paint = MeeshySelectionFeedbackRecipe.paint(recipe, shape, glow = 0f)
            assertThat(paint.silhouette.all { it == 0f }).isTrue()
            assertThat(paint.box).isEmpty()
        }
        assertThat(MeeshySelectionFeedbackRecipe.paint(recipe, MeeshySelectionHaloShape.Rounded(12.dp), glow = Float.NaN).box).isEmpty()
    }

    @Test
    fun `choisi la silhouette porte les deux lueurs, la boite arrondie les porte seule, jamais les deux`() {
        val recipe = MeeshySelectionFeedbackRecipe.halo(MeeshyGlassTone.Deep, isIncreasedContrast = false, scale = 2f)
        val silhouette = MeeshySelectionFeedbackRecipe.paint(recipe, MeeshySelectionHaloShape.Content, glow = 1f)
        assertThat(silhouette.silhouette).containsExactlyElementsIn(recipe.layers.map { it.opacity }).inOrder()
        assertThat(silhouette.box).isEmpty()
        val box = MeeshySelectionFeedbackRecipe.paint(recipe, MeeshySelectionHaloShape.Rounded(12.dp), glow = 1f)
        assertThat(box.silhouette.all { it == 0f }).isTrue()
        assertThat(box.box).containsExactlyElementsIn(recipe.layers).inOrder()
    }

    @Test
    fun `sans RenderEffect la silhouette retombe sur la boite arrondie, un media garde la sienne`() {
        val rounded = MeeshySelectionHaloShape.Rounded(8.dp)
        assertThat(MeeshySelectionFeedbackRecipe.effectiveShape(MeeshySelectionHaloShape.Content, supportsSilhouette = true)).isEqualTo(MeeshySelectionHaloShape.Content)
        assertThat(MeeshySelectionFeedbackRecipe.effectiveShape(MeeshySelectionHaloShape.Content, supportsSilhouette = false))
            .isEqualTo(MeeshySelectionHaloShape.Rounded(MeeshySelectionFeedbackRecipe.fallbackBoxRadius))
        assertThat(MeeshySelectionFeedbackRecipe.effectiveShape(rounded, supportsSilhouette = false)).isEqualTo(rounded)
    }

    @Test
    fun `seule la boite d'un media se remplit, une silhouette retombee ne peint que sa lueur exterieure`() {
        assertThat(MeeshySelectionFeedbackRecipe.boxFillsInside(MeeshySelectionHaloShape.Rounded(8.dp))).isTrue()
        assertThat(MeeshySelectionFeedbackRecipe.boxFillsInside(MeeshySelectionHaloShape.Content)).isFalse()
    }

    @Test
    fun `la recette des reperes reprend les mesures du canvas, telles quelles`() {
        val sheet = vectors().getValue("recette").jsonObject
        val style = MeeshySelectionFeedbackRecipe.guides()
        val engaged = sheet.getValue("engagee").jsonObject
        val candidates = sheet.getValue("candidates").jsonObject
        val bounds = sheet.getValue("contour").jsonObject
        assertThat(style.engagedWidth.toDouble()).isEqualTo(engaged.getValue("epaisseur").jsonPrimitive.double)
        assertThat(style.engagedEdgeWidth.toDouble()).isEqualTo(engaged.getValue("filet").jsonPrimitive.double)
        assertThat(style.candidateOpacity.toDouble()).isWithin(1e-6).of(candidates.getValue("opacite").jsonPrimitive.double)
        assertThat(style.candidateWidth.toDouble()).isEqualTo(candidates.getValue("epaisseur").jsonPrimitive.double)
        assertThat(style.candidateDash.map { it.toDouble() }).isEqualTo(candidates.getValue("tirets").jsonArray.map { it.jsonPrimitive.double })
        assertThat(style.boundsOpacity.toDouble()).isWithin(1e-6).of(bounds.getValue("opacite").jsonPrimitive.double)
        assertThat(style.boundsWidth.toDouble()).isEqualTo(bounds.getValue("epaisseur").jsonPrimitive.double)
        assertThat(style.boundsInset.toDouble()).isEqualTo(bounds.getValue("retrait").jsonPrimitive.double)
    }

    @Test
    fun `le jaune de l'accroche est un alias de warning, comme celui de la piste de coupe`() {
        assertThat(MeeshyMediaChromeColors.MediaSnap).isEqualTo(MeeshyPalette.Warning)
        assertThat(MeeshyMediaChromeColors.MediaSnap).isEqualTo(MeeshyMediaChromeColors.MediaTrim)
    }

    @Test
    fun `cent mouvements du doigt a lignes egales n'entrainent ni tic ni difference`() {
        val lines = MeeshySnapLines(vertical = listOf(0.5f))
        var taps = 0
        repeat(100) { MeeshySnapGuidesRule.perform(lines, lines, MeeshySnapHaptic.Light) { taps += 1 } }
        assertThat(taps).isEqualTo(0)
        val first = MeeshySnapGuidesRule.plan(isActive = true, engaged = lines, candidates = MeeshySnapLines.None)
        repeat(100) {
            val moved = MeeshySnapGuidesRule.plan(isActive = true, engaged = MeeshySnapLines(vertical = listOf(0.5f)), candidates = MeeshySnapLines())
            assertThat(moved).isEqualTo(first)
        }
        assertThat(lines).isEqualTo(MeeshySnapLines(vertical = listOf(0.5f)))
        assertThat(lines).isNotEqualTo(MeeshySnapLines(vertical = listOf(0.75f)))
    }

    @Test
    fun `contraste calcule depuis la recette, 12,6 sur noir, 1,7 sur blanc que le filet sombre releve`() {
        val sheet = vectors().getValue("contraste").jsonObject
        val tolerance = sheet.getValue("tolerance").jsonPrimitive.double
        val yellow = MeeshyMediaChromeColors.MediaSnap
        assertThat(abs(MeeshyKitColor.contrast(yellow, Color.Black) - sheet.getValue("surNoir").jsonPrimitive.double)).isLessThan(tolerance)
        assertThat(abs(MeeshyKitColor.contrast(yellow, Color.White) - sheet.getValue("surBlanc").jsonPrimitive.double)).isLessThan(tolerance)
        assertThat(MeeshySelectionFeedbackRecipe.ENGAGED_EDGE_WIDTH_DP).isGreaterThan(0f)
        val edgeOverWhite = MeeshyKitColor.mixed(Color.White, Color.Black, 0.5f)
        assertThat(MeeshyKitColor.contrast(yellow, edgeOverWhite)).isGreaterThan(MeeshyKitColor.contrast(yellow, Color.White) + 0.5)
    }

    // region La source

    @Test
    fun `ni cadre, ni poignee, ni badge, K23 ne peint qu'une lueur et des lignes`() {
        SOURCES.forEach { file ->
            val code = code(file)
            listOf(".border(", "BorderStroke", "Handle", "handle", "badge", "Badge").forEach {
                assertWithMessage("$file contient $it").that(code.contains(it)).isFalse()
            }
        }
    }

    @Test
    fun `aucun toucher, le halo n'agrandit pas la cible et les reperes ne captent rien`() {
        SOURCES.forEach { file ->
            val code = code(file)
            listOf("pointerInput", "clickable", "combinedClickable", "draggable", "transformable", "focusable", "hoverable", "detectTap", "detectDrag").forEach {
                assertWithMessage("$file contient $it").that(code.contains(it)).isFalse()
            }
        }
        assertThat(code("MeeshySnapGuides.kt")).contains("clearAndSetSemantics")
    }

    @Test
    fun `pas de miroir en RTL, une scene est un media`() {
        SOURCES.forEach { file ->
            val code = code(file)
            assertWithMessage(file).that(code.contains("LocalLayoutDirection")).isFalse()
            assertWithMessage(file).that(code.contains("layoutDirection ==")).isFalse()
        }
    }

    @Test
    fun `aucune couleur ni code en dur, aucune loi d'aimantation reecrite`() {
        SOURCES.forEach { file ->
            val code = code(file)
            listOf("Color(0x", "Color.White", "Color.Black", "Color.Yellow", "MeeshyPalette.TileRose", "0x", "snapTargets", "snapTolerance", "0.18", "0.82", "0.035").forEach {
                assertWithMessage("$file contient $it").that(code.contains(it)).isFalse()
            }
        }
    }

    @Test
    fun `le tic passe par le site unique des haptiques, jamais a la selection`() {
        assertThat(code("MeeshySnapGuides.kt")).contains("rememberMeeshyHaptics")
        assertThat(code("MeeshySelectionFeedback.kt").contains("Haptic")).isFalse()
    }

    @Test
    fun `seul l'alpha du halo s'anime, ni minuteur ni mise en page ni flou recalcule par image`() {
        val code = code("MeeshySelectionFeedback.kt")
        assertThat(Regex("animateTo\\(").findAll(code).count()).isEqualTo(1)
        listOf("delay(", "Timer", "onGloballyPositioned", "layout(", "Modifier.blur", "graphicsLayer {", "scale(").forEach {
            assertWithMessage("contient $it").that(code.contains(it)).isFalse()
        }
    }

    private fun code(file: String): String = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit/$file") }
        .first { it.isFile }
        .readLines()
        .filterNot { it.trim().startsWith("//") || it.trim().startsWith("*") || it.trim().startsWith("/*") }
        .joinToString("\n")

    // endregion

    private fun assertPoints(name: String, lines: MeeshySnapLines, size: List<Float>, expected: JsonObject) {
        val vertical = expected.getValue("verticales").jsonArray.map { it.jsonPrimitive.double.toFloat() }
        val horizontal = expected.getValue("horizontales").jsonArray.map { it.jsonPrimitive.double.toFloat() }
        assertWithMessage("$name x").that(MeeshySnapGuidesRule.points(lines.vertical, size[0])).containsExactlyElementsIn(vertical).inOrder()
        assertWithMessage("$name y").that(MeeshySnapGuidesRule.points(lines.horizontal, size[1])).containsExactlyElementsIn(horizontal).inOrder()
    }

    private fun fraction(element: JsonElement): Float = when (val content = element.jsonPrimitive.content) {
        "nan" -> Float.NaN
        "inf" -> Float.POSITIVE_INFINITY
        else -> content.toFloat()
    }

    private fun lines(element: JsonElement): MeeshySnapLines {
        val table = element.jsonObject
        return MeeshySnapLines(
            vertical = (table["verticales"] as? JsonArray).orEmpty().map(::fraction),
            horizontal = (table["horizontales"] as? JsonArray).orEmpty().map(::fraction),
        )
    }

    private fun vectors(): JsonObject = Json.parseToJsonElement(vectorsFile().readText()).jsonObject

    private fun vectorsFile(): File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "docs/product/kit/K23-MeeshySelectionFeedback.vectors.json") }
        .first { it.isFile }

    private fun rows(key: String): List<JsonObject> = vectors().getValue(key).jsonArray.map { it.jsonObject }.also { assertThat(it).isNotEmpty() }

    private fun JsonObject.text(key: String): String = getValue(key).jsonPrimitive.content
}
