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
import org.junit.Test

/**
 * K23 — le halo de sélection et les repères d'aimantation, lus comme des VALEURS : les repères, les tics, la source.
 * Miroir de `MeeshySelectionFeedbackTests` (iOS), et même fichier de vecteurs
 * (`docs/product/kit/K23-MeeshySelectionFeedback.vectors.json`).
 */
class MeeshySelectionFeedbackTest {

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
