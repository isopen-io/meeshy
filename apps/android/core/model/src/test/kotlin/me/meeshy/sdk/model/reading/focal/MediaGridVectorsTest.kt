package me.meeshy.sdk.model.reading.focal

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.testutil.SharedFixtures
import org.junit.Test

/**
 * Rejeu des vecteurs COMMUNS de la grille de médias (`media-grid.vectors.json`, #25144, décision porteur 2026-12-20 :
 * « les grilles de médias suivent les ratios de leurs pièces ») : vingt-trois cas écrits par un oracle Python
 * indépendant de la loi TypeScript (`media-grid-oracle.py`, versionné à côté d'eux : `check` les rejoue, `write` les
 * réécrit depuis leurs entrées), jamais générés en exécutant la loi, que le web, iOS et Android rejouent contre leur
 * propre code. Tolérance 1e-3 : les vecteurs sont arrondis à six décimales.
 */
class MediaGridVectorsTest {

    private val cases = SharedFixtures.vectors("reading-modes/media-grid.vectors.json")

    private val tolerance = 1e-3

    private fun ratiosOf(input: JsonObject): List<Double?> =
        input.getValue("ratios").jsonArray.map { element -> element.takeUnless { it is JsonNull }?.jsonPrimitive?.double }

    private fun layoutOf(input: JsonObject): MediaGridFrame? {
        val width = input.getValue("width").jsonPrimitive.double
        val spacing = input["spacing"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.double
        return if (spacing == null) MediaGridLayout.of(width, ratiosOf(input)) else MediaGridLayout.of(width, ratiosOf(input), spacing)
    }

    private fun JsonElement.number(key: String): Double = jsonObject.getValue(key).jsonPrimitive.double

    @Test
    fun `les vingt-trois vecteurs sont charges`() {
        assertThat(cases).hasSize(23)
        assertThat(cases.map { it.label }).containsNoDuplicates()
        assertThat(cases.count { it.expected == null || it.expected is JsonNull }).isEqualTo(4)
    }

    @Test
    fun `chaque vecteur se rejoue, hauteur et cases, a un millieme pres`() {
        cases.forEach { case ->
            val label = case.label.orEmpty()
            val expected = case.expected
            val actual = layoutOf(case.input)
            if (expected == null || expected is JsonNull) {
                assertWithMessage(label).that(actual).isNull()
                return@forEach
            }
            checkNotNull(actual) { "$label : la loi rend null, le vecteur attend une grille" }
            assertWithMessage("$label : hauteur").that(actual.height).isWithin(tolerance).of(expected.number("height"))
            val cells = expected.jsonObject.getValue("cells").jsonArray
            assertWithMessage("$label : nombre de cases").that(actual.cells).hasSize(cells.size)
            cells.forEachIndexed { index, cell ->
                val got = actual.cells[index]
                assertWithMessage("$label : case $index x").that(got.x).isWithin(tolerance).of(cell.number("x"))
                assertWithMessage("$label : case $index y").that(got.y).isWithin(tolerance).of(cell.number("y"))
                assertWithMessage("$label : case $index largeur").that(got.width).isWithin(tolerance).of(cell.number("width"))
                assertWithMessage("$label : case $index hauteur").that(got.height).isWithin(tolerance).of(cell.number("height"))
            }
        }
    }

    @Test
    fun `le plancher d une paire est 0,3 fois la largeur, jamais la moitie`() {
        val panoramas = cases.first { it.label == "deux-panoramas-1-8-touchent-le-plancher-de-0-3-fois-la-largeur" }
        assertThat(layoutOf(panoramas.input)!!.height).isWithin(tolerance).of(0.3 * 300)
        val landscapes = cases.first { it.label == "deux-paysages-4-3-se-posent-cote-a-cote-sans-rognage" }
        assertThat(layoutOf(landscapes.input)!!.height).isLessThan(0.5 * 300)
    }

    @Test
    fun `un rapport inconnu vaut un rapport de 4 sur 3, a l identique`() {
        val unknown = cases.first { it.label == "deux-rapports-inconnus-valent-4-3" }
        assertThat(layoutOf(unknown.input)).isEqualTo(MediaGridLayout.of(300.0, listOf(4.0 / 3.0, 4.0 / 3.0)))
    }
}
