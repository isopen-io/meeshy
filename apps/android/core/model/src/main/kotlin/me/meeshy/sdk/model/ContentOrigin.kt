package me.meeshy.sdk.model

import kotlinx.serialization.KSerializer
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.nullable
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive

/** Les deux familles qu'un lecteur voit : le direct reste nu, l'externe porte l'icône « ⇲ » (planche origine et audios). */
enum class OriginFamily { LIVE, EXTERNAL }

/**
 * Comment un contenu est né (#21177) — miroir de `packages/shared/types/content-origin.ts`. [FORWARDED] n'est jamais
 * déclaré par un client : seule la passerelle l'écrit, pour un transfert qu'elle a admis. Une valeur inconnue du fil
 * vaut absente, et l'absence ne montre aucun marqueur.
 */
enum class ContentOrigin(val wire: String) {
    CAPTURED("captured"),
    TYPED("typed"),
    PASTED("pasted"),
    IMPORTED("imported"),
    FORWARDED("forwarded"),
    ;

    val family: OriginFamily get() = if (this == CAPTURED || this == TYPED) OriginFamily.LIVE else OriginFamily.EXTERNAL

    val isExternal: Boolean get() = family == OriginFamily.EXTERNAL

    /** Ce qu'un client a le droit d'écrire sur le fil : tout sauf [FORWARDED]. */
    val declaredWire: String? get() = wire.takeUnless { this == FORWARDED }

    companion object {
        fun fromWire(raw: String?): ContentOrigin? = entries.firstOrNull { it.wire == raw }
    }
}

/** La nature d'un audio (#21179) — miroir de `AUDIO_KINDS` ; inconnue ou absente, le client garde son repli d'aujourd'hui. */
enum class AudioKind(val wire: String) {
    VOICE("voice"),
    FILE("file"),
    TALKIE("talkie"),
    VOICEMAIL("voicemail"),
    ;

    companion object {
        fun fromWire(raw: String?): AudioKind? = entries.firstOrNull { it.wire == raw }
    }
}

/** La seule loi d'affichage de l'origine : une bulle porte « ⇲ » dès que son texte ou une de ses pièces vient d'ailleurs. */
object ContentOriginMarker {
    fun isExternal(messageOrigin: String?, attachmentOrigins: List<String?>): Boolean =
        (listOf(messageOrigin) + attachmentOrigins).any { ContentOrigin.fromWire(it)?.isExternal == true }
}

val ApiMessage.showsExternalOrigin: Boolean
    get() = ContentOriginMarker.isExternal(origin, attachments.map { it.origin })

/** Une chaîne du fil qui ne coûte jamais son porteur : un objet, un tableau, un nombre ou un booléen valent absent. */
internal object TolerantWireStringSerializer : KSerializer<String?> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor.nullable

    override fun deserialize(decoder: Decoder): String? {
        val input = decoder as? JsonDecoder ?: return decoder.decodeString()
        return (input.decodeJsonElement() as? JsonPrimitive)?.takeIf { it.isString }?.content
    }

    override fun serialize(encoder: Encoder, value: String?) {
        if (value == null) encoder.encodeNull() else encoder.encodeString(value)
    }
}
