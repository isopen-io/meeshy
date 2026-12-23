package me.meeshy.core.e2ee.content

import java.math.BigDecimal
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonUnquotedLiteral

/**
 * **Le lieu fixe CHIFFRÉ** (#12526), miroir de `E2EESealedPlace.swift` et de `packages/shared/types/e2ee-sealed-place.ts` : en
 * conversation `e2ee`, une position voyage DANS le contenu libsignal, jamais à côté. Lecture tolérante : un lieu hors bornes
 * tombe, et le message se lit par son texte de repli.
 */
@Serializable
public data class E2eeSealedPlace(
    val address: String? = null,
    val category: String? = null,
    @Serializable(with = CanonicalCoordinate::class) val latitude: Double,
    @Serializable(with = CanonicalCoordinate::class) val longitude: Double,
    val name: String? = null,
) {
    /** Un lieu qu'un lecteur ne ferait pas tomber. */
    internal val isWithinContract: Boolean
        get() = latitude in -90.0..90.0 && longitude in -180.0..180.0 &&
            listOfNotNull(name, address, category).all { it.length <= TEXT_MAX_LENGTH }

    override fun toString(): String = "E2eeSealedPlace()"

    public companion object {
        /** La borne des textes d'un lieu, en unités UTF-16. */
        public const val TEXT_MAX_LENGTH: Int = 200

        internal fun of(value: JsonElement?): E2eeSealedPlace? = try {
            value?.let(::fieldsOf)?.let { fields ->
                E2eeSealedPlace(
                    address = fields.optionalString("address"),
                    category = fields.optionalString("category"),
                    latitude = fields.number("latitude"),
                    longitude = fields.number("longitude"),
                    name = fields.optionalString("name"),
                )
            }?.takeIf { it.isWithinContract }
        } catch (_: InvalidField) {
            null
        }
    }
}

/** Un nombre écrit comme `JSON.stringify` et `JSONEncoder` : `-12`, jamais `-12.0`, et sans exposant pour une coordonnée. */
@OptIn(ExperimentalSerializationApi::class)
internal object CanonicalCoordinate : KSerializer<Double> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("me.meeshy.e2ee.Coordinate", PrimitiveKind.DOUBLE)

    override fun deserialize(decoder: Decoder): Double = decoder.decodeDouble()

    override fun serialize(encoder: Encoder, value: Double) {
        val json = encoder as? JsonEncoder ?: return encoder.encodeDouble(value)
        val text = if (value == 0.0) "0" else BigDecimal(value.toString()).stripTrailingZeros().toPlainString()
        json.encodeJsonElement(JsonUnquotedLiteral(text))
    }
}
