package me.meeshy.sdk.model.appearance

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

/**
 * Le fond ET l'accent PERSONNELS d'une conversation : un choix du lecteur, stocké sur SA ligne de préférences et
 * synchronisé entre SES appareils, jamais partagé avec les autres membres. Lecture TOLÉRANTE PAR CHAMP ([read]) :
 * un fond d'une passerelle plus récente retombe sur Signature sans perdre l'accent, et inversement. Absent ⇔ Signature.
 *
 * Immuable : chaque choix rend une NOUVELLE valeur ([withSignature], [withPhotoVeil]…) ; un choix qui ne change rien
 * rend la même instance — l'appelant n'écrit alors rien au serveur.
 */
data class ConversationAppearance(
    val background: ConversationBackground = ConversationBackground.Signature,
    /** Clé de la gamme ; `null` = l'accent calculé de la conversation (« Automatique »). */
    val accent: String? = null,
    /** La couche animée facultative ; ignorée sous « Réduire les animations ». */
    val animate: Boolean = true,
) {
    val isDefault: Boolean get() = this == DEFAULT

    fun withSignature(): ConversationAppearance = copy(background = ConversationBackground.Signature)

    fun withDesign(pack: String, design: String): ConversationAppearance =
        copy(background = ConversationBackground.Design(pack, design))

    fun withSolid(color: String): ConversationAppearance = copy(background = ConversationBackground.Solid(color))

    /** Une photo arrive avec le voile et le flou du fichier précédent, sinon (0,3 ; 0). */
    fun withPhoto(attachmentId: String): ConversationAppearance {
        val current = background as? ConversationBackground.Media
        return copy(background = ConversationBackground.Photo(attachmentId, current?.veil ?: DEFAULT_PHOTO_VEIL, current?.blur ?: 0))
    }

    /** Le même cran, à l'arrondi flottant près, n'est pas un nouveau choix : la même instance revient. */
    fun withPhotoVeil(veil: Double): ConversationAppearance {
        val media = background as? ConversationBackground.Media ?: return this
        val stepped = ConversationBackground.steppedVeil(veil)
        if (abs(stepped - media.veil) < ConversationBackground.PHOTO_VEIL_STEP / 2) return this
        return copy(background = media.tuned(veil = stepped))
    }

    fun withPhotoBlur(blur: Int): ConversationAppearance {
        val media = background as? ConversationBackground.Media ?: return this
        val clamped = min(max(blur, 0), ConversationBackground.PHOTO_BLUR_MAX)
        return if (clamped == media.blur) this else copy(background = media.tuned(blur = clamped))
    }

    fun withAccent(key: String?): ConversationAppearance = if (key == accent) this else copy(accent = key)

    /** Le corps que la passerelle valide en STRICT : `accent` est un `null` EXPLICITE, jamais omis. */
    fun toWire(): JsonObject = JsonObject(
        mapOf(
            "v" to JsonPrimitive(VERSION),
            "background" to background.toWire(),
            "accent" to (accent?.let(::JsonPrimitive) ?: JsonNull),
            "animate" to JsonPrimitive(animate),
        ),
    )

    companion object {
        const val VERSION: Int = 1
        const val DEFAULT_PHOTO_VEIL: Double = 0.3
        val DEFAULT = ConversationAppearance()

        /**
         * Lecture TOLÉRANTE PAR CHAMP : une valeur qui n'est pas un objet rend le défaut ; un fond illisible
         * rend Signature ; un accent hors gamme ([isGamutKey]) rend « Automatique ». Jamais une conversation illisible.
         */
        fun read(element: JsonElement?, isGamutKey: (String) -> Boolean = { it.isNotEmpty() }): ConversationAppearance {
            val record = element as? JsonObject ?: return DEFAULT
            val accentKey = (record["accent"] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull
            return ConversationAppearance(
                background = ConversationBackground.read(record["background"]) ?: ConversationBackground.Signature,
                accent = accentKey?.takeIf(isGamutKey),
                animate = (record["animate"] as? JsonPrimitive)?.booleanOrNull ?: true,
            )
        }
    }
}
