package me.meeshy.sdk.model

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/** Un fait que `GET /conversations/:id?fields=` sert seul ; [wireName] est le nom que la passerelle lui donne (`CONVERSATION_DETAIL_SERVED_FIELDS`). */
enum class ConversationFact(val wireName: String) {
    TYPE("type"),
    ENCRYPTION_MODE("encryptionMode"),
    IS_ACTIVE("isActive"),
    OPEN_COMMUNITY("openCommunity"),
}

/**
 * **Un seul fait d'une conversation, lu sans sa fiche (#26658)**, miroir de `ConversationFacts` iOS. Ce n'est pas une
 * [ApiConversation] à trous, et cela tient à dessein : une réponse réduite, rangée au cache, effacerait le titre, les membres
 * et le dernier message de la ligne.
 *
 * [served] dit ce que la réponse porte vraiment : un mode de chiffrement servi `null` est une réponse (en clair), un mode
 * absent n'en est pas une.
 */
@Serializable(with = ConversationFactsSerializer::class)
data class ConversationFacts(
    val type: String?,
    val encryptionMode: String?,
    val isActive: Boolean?,
    val openCommunity: Boolean?,
    val served: Set<ConversationFact>,
) {
    /** Les faits tirés d'une fiche entière : elle répond à tous, même par un silence. */
    constructor(conversation: ApiConversation) : this(
        type = conversation.type,
        encryptionMode = conversation.encryptionMode,
        isActive = conversation.isActive,
        openCommunity = conversation.openCommunity,
        served = ConversationFact.entries.toSet(),
    )
}

@Serializable
private data class ConversationFactsBody(
    val type: String? = null,
    val encryptionMode: String? = null,
    val isActive: Boolean? = null,
    val openCommunity: Boolean? = null,
)

/** Une valeur du mauvais type échoue, comme dans une fiche : elle ne se lit jamais `null`, donc jamais « en clair ». */
object ConversationFactsSerializer : KSerializer<ConversationFacts> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor

    override fun deserialize(decoder: Decoder): ConversationFacts {
        val input = decoder as? JsonDecoder ?: throw SerializationException("lecture JSON uniquement")
        val served = input.decodeJsonElement() as? JsonObject ?: throw SerializationException("les faits d'une conversation sont un objet")
        val body = input.json.decodeFromJsonElement(ConversationFactsBody.serializer(), served)
        return ConversationFacts(
            type = body.type,
            encryptionMode = body.encryptionMode,
            isActive = body.isActive,
            openCommunity = body.openCommunity,
            served = ConversationFact.entries.filter { it.wireName in served }.toSet(),
        )
    }

    override fun serialize(encoder: Encoder, value: ConversationFacts) {
        encoder.encodeSerializableValue(
            ConversationFactsBody.serializer(),
            ConversationFactsBody(value.type, value.encryptionMode, value.isActive, value.openCommunity),
        )
    }
}
