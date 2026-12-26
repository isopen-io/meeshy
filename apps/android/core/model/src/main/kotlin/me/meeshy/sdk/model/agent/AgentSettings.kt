package me.meeshy.sdk.model.agent

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray

/** Le ton des réponses. Un ton que cette version ne connaît pas se lit comme le défaut, jamais comme une erreur. */
@Serializable(with = AgentToneSerializer::class)
enum class AgentTone(val wire: String) {
    FRIENDLY("friendly"),
    DIRECT("direct"),
    FUNNY("funny"),
    CALM("calm"),
}

/** La longueur des réponses, avec la même tolérance. */
@Serializable(with = AgentReplyLengthSerializer::class)
enum class AgentReplyLength(val wire: String) {
    SHORT("short"),
    MEDIUM("medium"),
    LONG("long"),
}

/** La manière de répondre de l'agent. Aucun réglage n'est obligatoire, aucun ne change ce qu'il a le droit de lire. */
@Serializable
data class AgentSettings(
    val tone: AgentTone = AgentTone.FRIENDLY,
    val length: AgentReplyLength = AgentReplyLength.SHORT,
    /** `null` : la langue du message auquel il répond. */
    val language: String? = null,
    val interests: List<String> = emptyList(),
    val avoid: List<String> = emptyList(),
) {
    fun applying(change: AgentSettingsChange): AgentSettings = when (change) {
        is AgentSettingsChange.Tone -> copy(tone = change.value)
        is AgentSettingsChange.Length -> copy(length = change.value)
        is AgentSettingsChange.Language -> copy(language = change.value)
        is AgentSettingsChange.Interests -> copy(interests = change.value)
        is AgentSettingsChange.Avoid -> copy(avoid = change.value)
    }

    companion object {
        val DEFAULTS: AgentSettings = AgentSettings()
    }
}

/** UN réglage changé : seule sa clé part, les autres ne bougent pas. */
sealed class AgentSettingsChange(private val key: String) {
    data class Tone(val value: AgentTone) : AgentSettingsChange("tone")
    data class Length(val value: AgentReplyLength) : AgentSettingsChange("length")
    data class Language(val value: String?) : AgentSettingsChange("language")
    data class Interests(val value: List<String>) : AgentSettingsChange("interests")
    data class Avoid(val value: List<String>) : AgentSettingsChange("avoid")

    /** Les deux changements portent-ils sur le même réglage ? Le second remplace alors le premier. */
    fun concernsSameSettingAs(other: AgentSettingsChange): Boolean = key == other.key

    /**
     * Le corps de `PATCH /me/agent/settings`. `null` y est EXPLICITE : « la langue de mon message » est une valeur, une
     * clé absente ne changerait rien, et le `Json` du transport retire les `null` d'un objet typé.
     */
    fun body(): JsonObject = JsonObject(mapOf(key to value()))

    private fun value(): JsonElement = when (this) {
        is Tone -> JsonPrimitive(value.wire)
        is Length -> JsonPrimitive(value.wire)
        is Language -> JsonPrimitive(value)
        is Interests -> topics(value)
        is Avoid -> topics(value)
    }

    private fun topics(value: List<String>): JsonElement = buildJsonArray { value.forEach { add(JsonPrimitive(it)) } }
}

internal object AgentToneSerializer : KSerializer<AgentTone> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("me.meeshy.sdk.model.agent.AgentTone", PrimitiveKind.STRING)
    override fun serialize(encoder: Encoder, value: AgentTone) = encoder.encodeString(value.wire)
    override fun deserialize(decoder: Decoder): AgentTone {
        val wire = decoder.decodeString()
        return AgentTone.entries.firstOrNull { it.wire == wire } ?: AgentSettings.DEFAULTS.tone
    }
}

internal object AgentReplyLengthSerializer : KSerializer<AgentReplyLength> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("me.meeshy.sdk.model.agent.AgentReplyLength", PrimitiveKind.STRING)
    override fun serialize(encoder: Encoder, value: AgentReplyLength) = encoder.encodeString(value.wire)
    override fun deserialize(decoder: Decoder): AgentReplyLength {
        val wire = decoder.decodeString()
        return AgentReplyLength.entries.firstOrNull { it.wire == wire } ?: AgentSettings.DEFAULTS.length
    }
}
