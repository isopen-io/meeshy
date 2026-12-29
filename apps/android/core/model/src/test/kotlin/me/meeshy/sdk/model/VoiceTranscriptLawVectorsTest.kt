package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.model.reading.ReadingVectors
import me.meeshy.sdk.translation.TranslationAction
import org.junit.Test

/** Les langues d'un vocal et le repli de sa transcription (#26780), rejoués sur les vecteurs communs. Sur divergence, le TypeScript a raison. */
class VoiceTranscriptLawVectorsTest {

    private fun JsonObject.strings(key: String): List<String> = getValue(key).jsonArray.map { it.jsonPrimitive.content }

    private fun json(values: List<String>): JsonElement = JsonArray(values.map(::JsonPrimitive))

    private fun replay(name: String, atLeast: Int, law: (JsonObject) -> JsonElement) {
        val vectors = ReadingVectors.load("$name.vectors.json")
        assertThat(vectors.size).isAtLeast(atLeast)
        vectors.forEach { ReadingVectors.assertJsonEquals(it.label, it.expected, law(it.input)) }
    }

    @Test
    fun `les langues offertes sous un vocal`() = replay("voice-languages", atLeast = 11) { input ->
        json(VoiceTranscriptLaw.languages(input["origin"]?.jsonPrimitive?.contentOrNull, input.strings("tracks")))
    }

    @Test
    fun `les drapeaux du lecteur font deja le geste de la marque`() = replay("voice-flags-offer", atLeast = 14) { input ->
        val action = action(input.getValue("action").jsonObject)
        JsonPrimitive(VoiceTranscriptLaw.flagsOffer(action, input["heard"]?.jsonPrimitive?.contentOrNull, input.strings("languages")))
    }

    private fun action(raw: JsonObject): TranslationAction = when (raw["action"]?.jsonPrimitive?.contentOrNull) {
        "none" -> TranslationAction.None
        "show-original" -> TranslationAction.ShowOriginal
        else -> TranslationAction.Translate(
            language = raw.getValue("language").jsonPrimitive.content,
            state = TranslationAction.State.entries.first { it.wire == raw.getValue("state").jsonPrimitive.content },
        )
    }

    @Test
    fun `le repli d'une transcription longue`() = replay("transcript-fold", atLeast = 12) { input ->
        val folded = VoiceTranscriptLaw.fold(input.strings("segments"))
        buildJsonObject {
            put("isLong", JsonPrimitive(folded.isLong))
            put("shown", json(folded.shown))
        }
    }

    @Test
    fun `le segment coupe garde ses bornes et les segments gardes ne changent pas`() {
        val segments = listOf(
            MessageTranscriptionSegment(text = "bonjour", startTime = 0.0, endTime = 1.0),
            MessageTranscriptionSegment(text = "tout le monde", startTime = 1.0, endTime = 4.0),
            MessageTranscriptionSegment(text = "à demain", startTime = 4.0, endTime = 5.0),
        )

        val excerpt = VoiceTranscriptLaw.excerpt(segments, shown = listOf("bonjour", "tout le…"))

        assertThat(excerpt).containsExactly(
            segments[0],
            MessageTranscriptionSegment(text = "tout le…", startTime = 1.0, endTime = 4.0),
        ).inOrder()
    }
}
