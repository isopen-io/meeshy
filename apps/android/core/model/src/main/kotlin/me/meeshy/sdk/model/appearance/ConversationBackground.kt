package me.meeshy.sdk.model.appearance

import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull

/**
 * Le fond d'une conversation (#10631, spec § 5.4) — miroir de `ConversationBackground` (Swift) et de
 * `packages/shared/types/conversation-appearance.ts`, qui fait foi.
 */
sealed interface ConversationBackground {
    data object Signature : ConversationBackground
    data class Design(val pack: String, val design: String) : ConversationBackground
    data class Solid(val color: String) : ConversationBackground

    /** Un fond de FICHIER : la pièce, son voile, son flou. Une vidéo se règle comme une photo. */
    sealed interface Media : ConversationBackground {
        val attachmentId: String
        val veil: Double
        val blur: Int

        fun tuned(veil: Double = this.veil, blur: Int = this.blur): Media
    }

    data class Photo(override val attachmentId: String, override val veil: Double, override val blur: Int) : Media {
        override fun tuned(veil: Double, blur: Int): Photo = copy(veil = veil, blur = blur)
    }

    /** #26356 — lue en muet et en boucle. */
    data class Video(override val attachmentId: String, override val veil: Double, override val blur: Int) : Media {
        override fun tuned(veil: Double, blur: Int): Video = copy(veil = veil, blur = blur)
    }

    fun toWire(): JsonObject = JsonObject(
        when (this) {
            Signature -> mapOf("kind" to JsonPrimitive("signature"))
            is Design -> mapOf("kind" to JsonPrimitive("design"), "pack" to JsonPrimitive(pack), "design" to JsonPrimitive(design))
            is Solid -> mapOf("kind" to JsonPrimitive("solid"), "color" to JsonPrimitive(color))
            is Photo -> mediaWire("photo", this)
            is Video -> mediaWire("video", this)
        },
    )

    companion object {
        const val PHOTO_VEIL_MAX: Double = 0.8
        const val PHOTO_VEIL_STEP: Double = 0.05
        const val PHOTO_BLUR_MAX: Int = 24

        /** Un voile ne se règle que par pas de 0,05 (le contrat serveur refuse les autres valeurs). */
        fun steppedVeil(veil: Double): Double {
            val clamped = min(max(veil, 0.0), PHOTO_VEIL_MAX)
            return (clamped / PHOTO_VEIL_STEP).roundToInt() * 5 / 100.0
        }

        /** Le fond PEINT : [personal] s'il est choisi, sinon celui de tous, sinon Signature (le fond du type). */
        fun elect(personal: ConversationBackground, shared: ConversationBackground?): ConversationBackground =
            if (personal == Signature && shared != null) shared else personal

        /** TOLÉRANT : un champ ajouté par une passerelle plus récente est ignoré ; un fond illisible ou inconnu rend `null`. */
        fun read(element: JsonElement?): ConversationBackground? {
            val record = element as? JsonObject ?: return null
            return when (record.word("kind")) {
                "signature" -> Signature
                "design" -> Design(record.word("pack") ?: return null, record.word("design") ?: return null)
                "solid" -> Solid(record.word("color") ?: return null)
                "photo" -> record.media(::Photo)
                "video" -> record.media(::Video)
                else -> null
            }
        }

        private fun JsonObject.word(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull

        private fun JsonObject.media(build: (String, Double, Int) -> Media): Media? {
            val attachmentId = word("attachmentId") ?: return null
            val veil = (this["veil"] as? JsonPrimitive)?.doubleOrNull ?: return null
            val blur = (this["blur"] as? JsonPrimitive)?.intOrNull ?: return null
            return build(attachmentId, veil.coerceIn(0.0, PHOTO_VEIL_MAX), blur.coerceIn(0, PHOTO_BLUR_MAX))
        }

        private fun mediaWire(kind: String, media: Media) = mapOf(
            "kind" to JsonPrimitive(kind),
            "attachmentId" to JsonPrimitive(media.attachmentId),
            "veil" to JsonPrimitive(media.veil),
            "blur" to JsonPrimitive(media.blur),
        )
    }
}

/** `Conversation.sharedBackground` (#26356) : le fond posé pour TOUS, `{ v: 1, background }`, `null` quand il n'y en a pas. */
object SharedConversationBackground {
    private const val VERSION = 1

    /** Signature n'est pas un fond commun : le retirer s'écrit `null`. */
    fun toWire(background: ConversationBackground): JsonObject? = background.takeUnless { it == ConversationBackground.Signature }
        ?.let { JsonObject(mapOf("v" to JsonPrimitive(VERSION), "background" to it.toWire())) }

    /** TOLÉRANT : un fond commun illisible, d'une passerelle plus récente ou qui dirait Signature se lit « aucun ». */
    fun read(element: JsonElement?): ConversationBackground? =
        ConversationBackground.read((element as? JsonObject)?.get("background"))?.takeUnless { it == ConversationBackground.Signature }
}
