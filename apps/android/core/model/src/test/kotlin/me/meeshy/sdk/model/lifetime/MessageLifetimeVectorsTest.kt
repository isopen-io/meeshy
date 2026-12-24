package me.meeshy.sdk.model.lifetime

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import me.meeshy.sdk.testutil.SharedFixtures
import me.meeshy.sdk.testutil.stringOrNull
import org.junit.Test

/**
 * La durée de vie des messages (#26334) rejouée sur le MÊME fichier que TypeScript et Swift,
 * `packages/shared/fixtures/message-lifetime.vectors.json`.
 */
class MessageLifetimeVectorsTest {

    private val root: JsonObject = SharedFixtures.root("message-lifetime.vectors.json")

    private fun cases(key: String): List<JsonObject> = root.getValue(key).jsonArray.map { it.jsonObject }

    @Test
    fun `les durees proposees et les bornes sont celles de la loi partagee`() {
        val bounds = root.getValue("bounds").jsonObject
        assertThat(MessageLifetime.PRESETS_SECONDS).isEqualTo(root.getValue("presetsSeconds").jsonArray.map { it.jsonPrimitive.int })
        assertThat(MessageLifetime.MIN_SECONDS).isEqualTo(bounds.getValue("min").jsonPrimitive.int)
        assertThat(MessageLifetime.MAX_SECONDS).isEqualTo(bounds.getValue("max").jsonPrimitive.int)
        assertThat(MessageLifetime.STEP_SECONDS).isEqualTo(bounds.getValue("step").jsonPrimitive.int)
    }

    @Test
    fun `un reglage admet et refuse les memes durees que la loi partagee`() {
        val vectors = cases("admission")
        assertThat(vectors.size).isAtLeast(17)
        vectors.forEach { vector ->
            assertWithMessage(vector.stringOrNull("_label"))
                .that(MessageLifetime.isAdmissible(MessageLifetime.wholeNumber(vector.getValue("input"))))
                .isEqualTo(vector.getValue("expected").jsonPrimitive.boolean)
        }
    }

    @Test
    fun `une duree se dit par les memes unites que la loi partagee`() {
        val vectors = cases("display")
        assertThat(vectors.size).isAtLeast(33)
        vectors.forEach { vector ->
            assertWithMessage(vector.stringOrNull("_label"))
                .that(MessageLifetime.wholeNumber(vector.getValue("input"))?.let(MessageLifetime::parts))
                .isEqualTo(expectedParts(vector.getValue("expected")))
        }
    }

    @Test
    fun `seul un nombre entier du fil est une duree`() {
        assertThat(MessageLifetime.wholeNumber(JsonPrimitive(3600))).isEqualTo(3600L)
        assertThat(MessageLifetime.wholeNumber(JsonPrimitive(3600.0))).isEqualTo(3600L)
        assertThat(MessageLifetime.wholeNumber(JsonPrimitive("3600"))).isNull()
        assertThat(MessageLifetime.wholeNumber(JsonPrimitive(1.5))).isNull()
        assertThat(MessageLifetime.wholeNumber(JsonPrimitive(true))).isNull()
        assertThat(MessageLifetime.wholeNumber(JsonNull)).isNull()
        assertThat(MessageLifetime.wholeNumber(JsonArray(emptyList()))).isNull()
        assertThat(MessageLifetime.wholeNumber(null)).isNull()
    }

    private fun expectedParts(element: JsonElement): MessageLifetimeParts? {
        if (element is JsonNull) return null
        val expected = element.jsonObject
        return MessageLifetimeParts(
            parts = expected.getValue("parts").jsonArray.map { it.jsonObject }.map { part ->
                MessageLifetimePart(
                    value = part.getValue("value").jsonPrimitive.long,
                    unit = MessageLifetimeUnit.valueOf(part.getValue("unit").jsonPrimitive.content.uppercase()),
                )
            },
            approximate = expected.getValue("approximate").jsonPrimitive.boolean,
        )
    }
}
