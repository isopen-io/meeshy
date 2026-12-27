package me.meeshy.sdk.translation

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import me.meeshy.sdk.model.reading.ReadingVectors
import me.meeshy.sdk.translation.ConversationTranslationOffer.Event
import me.meeshy.sdk.translation.TranslationDisplay.Setting
import org.junit.Test

/**
 * La loi de l'offre « Toujours traduire cette conversation » (#26427) rejouée sur les vecteurs
 * communs. Sur divergence, le TypeScript a raison.
 */
class ConversationTranslationOfferVectorParityTest {

    @Test
    fun `l'offre et ses transitions`() {
        val vectors = ReadingVectors.load("conversation-translation-offer.vectors.json")
        assertThat(vectors.size).isAtLeast(50)
        vectors.forEach { vector ->
            val event = event(vector.input.getValue("event").jsonObject)
            val step = ConversationTranslationOffer.step(state(vector.input.getValue("state").jsonObject), event)
            val actual = buildJsonObject {
                if (event is Event.SuiteTranslated) put("offers", JsonPrimitive(ConversationTranslationOffer.offers(event.input)))
                put("state", json(step.state))
                put("write", JsonPrimitive(step.write?.wire))
                put("marksShown", JsonPrimitive(step.marksShown))
            }
            ReadingVectors.assertJsonEquals(vector.label, vector.expected, actual)
        }
    }

    private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.flag(key: String): Boolean = checkNotNull((this[key] as? JsonPrimitive)?.booleanOrNull) { "$key absent de $this" }
    private fun JsonObject.whole(key: String): Long = checkNotNull((this[key] as? JsonPrimitive)?.longOrNull) { "$key absent de $this" }

    private fun setting(raw: JsonElement?): Setting = when {
        raw == null || raw is JsonNull -> Setting.UNSET
        raw is JsonPrimitive && raw.isString -> Setting.of(raw.content)
        else -> Setting.UNREADABLE
    }

    private fun engine(raw: JsonObject): TranslationEngineDecision = when (raw.text("use")) {
        "available" -> TranslationEngineDecision.Available
        "device" -> TranslationEngineDecision.Device(raw.flag("asksDownload"), raw.flag("keepsResult"))
        "meeshy" -> TranslationEngineDecision.Meeshy
        "none" -> TranslationEngineDecision.None(TranslationEngineDecision.Refusal.entries.first { it.wire == raw.text("reason") })
        else -> error("moteur inconnu : $raw")
    }

    private fun state(raw: JsonObject): ConversationTranslationOffer = when (raw.text("kind")) {
        "none" -> ConversationTranslationOffer.None
        "offer" -> ConversationTranslationOffer.Offer
        "confirmation" -> ConversationTranslationOffer.Confirmation(raw.whole("until"))
        else -> error("état inconnu : $raw")
    }

    private fun event(raw: JsonObject): Event = when (raw.text("kind")) {
        "suite-translated" -> Event.SuiteTranslated(
            ConversationTranslationOffer.Input(
                translatedSuites = raw.whole("translatedSuites").toInt(),
                conversationDisplay = setting(raw["conversationDisplay"]),
                accountDisplay = setting(raw["accountDisplay"]),
                wasShown = raw.flag("wasShown"),
                engine = engine(raw.getValue("engine").jsonObject),
            ),
        )
        "settings-changed" -> Event.SettingsChanged(setting(raw["conversationDisplay"]), setting(raw["accountDisplay"]))
        "activate" -> Event.Activate(raw.whole("at"))
        "undo" -> Event.Undo(raw.whole("at"))
        "typed" -> Event.Typed
        "sent" -> Event.Sent
        "left" -> Event.Left
        "closed" -> Event.Closed
        "tick" -> Event.Tick(raw.whole("at"))
        else -> error("événement inconnu : $raw")
    }

    private fun json(state: ConversationTranslationOffer): JsonObject = when (state) {
        ConversationTranslationOffer.None -> JsonObject(mapOf("kind" to JsonPrimitive("none")))
        ConversationTranslationOffer.Offer -> JsonObject(mapOf("kind" to JsonPrimitive("offer")))
        is ConversationTranslationOffer.Confirmation ->
            JsonObject(mapOf("kind" to JsonPrimitive("confirmation"), "until" to JsonPrimitive(state.untilMillis)))
    }
}
