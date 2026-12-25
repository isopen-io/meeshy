package me.meeshy.sdk.model.socket

import kotlinx.serialization.KSerializer
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.ApiMessage

/**
 * LE MESSAGE QUE PORTENT `message:new` ET `message:edited` (#26334). Sa citation a trois états : servie ; `null`, il n'y a plus
 * rien à en montrer ; absente, celle que la ligne tient reste. Le décodage ordinaire confond les deux derniers,
 * [ApiMessage.quoteWithdrawn] les distingue.
 *
 * Un `null` ne retire rien d'un message qui n'en nomme aucun autre : la passerelle ignore ce que cite un message chiffré de
 * bout en bout.
 */
object SocketMessageFrame : KSerializer<ApiMessage> {

    private const val QUOTE = "replyTo"

    private val message = ApiMessage.serializer()

    override val descriptor: SerialDescriptor = message.descriptor

    override fun deserialize(decoder: Decoder): ApiMessage {
        val input = decoder as? JsonDecoder ?: return message.deserialize(decoder)
        val frame = input.decodeJsonElement()
        val served = input.json.decodeFromJsonElement(message, frame)
        val saysNothingLeft = served.replyToId != null && (frame as? JsonObject)?.get(QUOTE) is JsonNull
        return if (saysNothingLeft) served.copy(quoteWithdrawn = true) else served
    }

    override fun serialize(encoder: Encoder, value: ApiMessage) = message.serialize(encoder, value)
}
