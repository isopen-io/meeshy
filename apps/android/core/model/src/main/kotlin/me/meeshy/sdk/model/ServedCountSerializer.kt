package me.meeshy.sdk.model

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.KSerializer
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.nullable
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive

/**
 * Un compteur de vues uniques servi hors des bornes d'un entier s'y RAMÈNE, illisible il est absent (#26446) : kotlinx
 * ferait sinon échouer la charge entière, donc la page de messages ou la pièce qui le porte.
 */
@OptIn(ExperimentalSerializationApi::class)
internal object ServedCountSerializer : KSerializer<Int?> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor.nullable

    override fun deserialize(decoder: Decoder): Int? = servedCount(decoder)

    override fun serialize(encoder: Encoder, value: Int?) {
        if (value == null) encoder.encodeNull() else encoder.encodeInt(value)
    }
}

/** [ServedCountSerializer] d'un compteur qui vaut zéro quand il est absent. */
internal object ServedCountOrZeroSerializer : KSerializer<Int> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor

    override fun deserialize(decoder: Decoder): Int = servedCount(decoder) ?: 0

    override fun serialize(encoder: Encoder, value: Int) = encoder.encodeInt(value)
}

private fun servedCount(decoder: Decoder): Int? {
    val primitive = (decoder as? JsonDecoder)?.decodeJsonElement() as? JsonPrimitive
    return primitive?.content?.toDoubleOrNull()?.takeUnless(Double::isNaN)?.toInt()
}
