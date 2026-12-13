package me.meeshy.sdk.model.scene

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.testutil.SharedFixtures
import me.meeshy.sdk.testutil.stringOrNull
import org.junit.Test

/**
 * Rejoue `packages/shared/fixtures/scene-object-scale/scene-object-scale.vectors.json` (#23045) — la loi de taille
 * des objets posés sur une scène, écrite en TypeScript (`packages/shared/utils/scene-object-scale.ts`, qui fait foi)
 * — contre [SceneObjectScalePolicy]. Même rejeu que `SceneObjectScaleVectorTests.swift`. Une valeur illisible s'écrit
 * en chaîne (`"NaN"`, `"Infinity"`, `"-Infinity"`) et se décode comme en TypeScript.
 */
class SceneObjectScaleVectorParityTest {

    private val root = SharedFixtures.root(VECTORS)

    private fun cases(family: String): List<JsonObject> =
        root[family]?.jsonArray?.map { it.jsonObject } ?: error("$VECTORS : famille `$family` absente")

    private fun JsonObject.number(key: String): Double = this[key]?.let(::decode) ?: error("clé `$key` absente")

    private fun JsonObject.input(): JsonObject = this["input"]?.jsonObject ?: error("cas sans `input`")

    private fun JsonObject.label(): String = this["_label"].stringOrNull() ?: "vecteur sans étiquette"

    private fun replay(family: String, law: (JsonObject) -> Double) {
        cases(family).forEach { case ->
            val expected = case.number("expected")
            val actual = law(case.input())
            assertWithMessage("$family — ${case.label()}").that(actual).isWithin(TOLERANCE * maxOf(1.0, kotlin.math.abs(expected))).of(expected)
        }
    }

    @Test
    fun `the shared vectors are read, every family is there`() {
        assertThat(cases("floor")).isNotEmpty()
        assertThat(cases("settled").size).isAtLeast(20)
        assertThat(cases("entered").size).isAtLeast(14)
        assertThat(cases("settledBackground")).isNotEmpty()
        assertThat(cases("sanitized")).isNotEmpty()
    }

    @Test
    fun `the constants are the TypeScript ones`() {
        val constants = root["constants"]?.jsonObject ?: error("constantes absentes")
        assertThat(SceneObjectScalePolicy.MIN_SIDE_DESIGN_PX).isEqualTo(constants.number("minimumRenderedSide"))
        val range = constants["backgroundRange"]?.jsonObject ?: error("plage du fond absente")
        assertThat(SceneObjectScalePolicy.BACKGROUND_RANGE.start).isEqualTo(range.number("lowerBound"))
        assertThat(SceneObjectScalePolicy.BACKGROUND_RANGE.endInclusive).isEqualTo(range.number("upperBound"))
    }

    @Test
    fun `an unreadable value decodes as in TypeScript`() {
        assertThat(decode(kotlinx.serialization.json.JsonPrimitive("NaN")).isNaN()).isTrue()
        assertThat(decode(kotlinx.serialization.json.JsonPrimitive("Infinity"))).isEqualTo(Double.POSITIVE_INFINITY)
        assertThat(decode(kotlinx.serialization.json.JsonPrimitive("-Infinity"))).isEqualTo(Double.NEGATIVE_INFINITY)
    }

    @Test
    fun `floor replays the shared vectors`() = replay("floor") { SceneObjectScalePolicy.floorFor(it.number("unitSide")) }

    @Test
    fun `settled replays the shared vectors`() = replay("settled") {
        SceneObjectScalePolicy.settled(base = it.number("base"), gestureScale = it.number("gestureScale"), smallestSideDesignPx = it.number("unitSide"))
    }

    @Test
    fun `entered replays the shared vectors`() = replay("entered") {
        SceneObjectScalePolicy.entered(it.number("requested"), current = it.number("current"), smallestSideDesignPx = it.number("unitSide"))
    }

    @Test
    fun `settledBackground replays the shared vectors`() = replay("settledBackground") {
        SceneObjectScalePolicy.settledBackground(base = it.number("base"), gestureScale = it.number("gestureScale"))
    }

    @Test
    fun `sanitized replays the shared vectors`() = replay("sanitized") { SceneObjectScalePolicy.served(it.number("scale")) }

    private companion object {
        const val VECTORS = "scene-object-scale/scene-object-scale.vectors.json"
        const val TOLERANCE = 1e-12

        fun decode(element: JsonElement): Double {
            val primitive = element.jsonPrimitive
            if (!primitive.isString) return primitive.content.toDouble()
            return when (primitive.content) {
                "NaN" -> Double.NaN
                "Infinity" -> Double.POSITIVE_INFINITY
                "-Infinity" -> Double.NEGATIVE_INFINITY
                else -> error("valeur illisible inattendue : ${primitive.content}")
            }
        }
    }
}
