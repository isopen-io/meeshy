package me.meeshy.core.e2ee.content

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import me.meeshy.core.e2ee.attachment.E2eeAttachmentCipher
import me.meeshy.core.e2ee.attachment.E2eeAttachmentSecret

/** La nature d'une pièce ; une nature d'une version ultérieure se lit [FILE], jamais « illisible ». */
@Serializable
public enum class E2eeAttachmentKind {
    @SerialName("image")
    IMAGE,

    @SerialName("video")
    VIDEO,

    @SerialName("audio")
    AUDIO,

    @SerialName("file")
    FILE,
}

/** La transcription faite sur l'appareil émetteur : jamais par le serveur. */
@Serializable
public data class E2eeAttachmentTranscript(val language: String? = null, val text: String)

/** L'affiche d'une vidéo ou la vignette d'une photo : un AUTRE blob, sous sa propre clé. */
@Serializable
public data class E2eeAttachmentThumbnail(
    val contentType: String,
    val digest: String,
    val id: String,
    val key: String,
    val size: Long,
) {
    public val secret: E2eeAttachmentSecret? get() = secretOf(key, digest, size)

    override fun toString(): String = "E2eeAttachmentThumbnail(size=$size)"
}

/**
 * **Ce qui désigne et rouvre une pièce jointe chiffrée de bout en bout** (#13047), miroir de `E2EEAttachmentPointer`
 * (`packages/MeeshySDK/.../Models/E2EE/E2EEAttachmentPointer.swift`) et de `packages/shared/types/e2ee-attachment-pointer.ts`.
 * Il voyage DANS [E2eeContent], donc sous libsignal : seuls les appareils destinataires lisent la clé, le condensat, le nom,
 * le type, la taille exacte, la durée et la transcription. Le serveur ne garde que le blob ([id]), opaque.
 *
 * Les propriétés sont dans l'ordre alphabétique de leurs clés, comme celles de [E2eeContent] : le JSON canonique d'iOS.
 */
@Serializable
public data class E2eeAttachmentPointer(
    val contentType: String,
    /** SHA-256 du blob entier, en base64 : vérifié avant tout déchiffrement. */
    val digest: String,
    val durationMs: Long? = null,
    val fileName: String? = null,
    val height: Long? = null,
    /** L'identifiant serveur du blob (`MessageAttachment.id`). */
    val id: String,
    /** 64 octets en base64 : 32 pour AES-256-CBC, 32 pour HMAC-SHA256. */
    val key: String,
    val kind: E2eeAttachmentKind,
    /** Ce que l'auteur impose à la pièce (#26446) ; `null` : un client antérieur ne l'a pas dit, et la pièce ne sort pas. */
    val protection: E2eeAttachmentProtection? = null,
    val scheme: String,
    /** La taille EXACTE du clair, en octets ; le serveur n'en voit que l'arrondi. */
    val size: Long,
    val thumbHash: String? = null,
    val thumbnail: E2eeAttachmentThumbnail? = null,
    val transcript: E2eeAttachmentTranscript? = null,
    val width: Long? = null,
) {
    /**
     * Cet appareil sait-il rouvrir ce blob ? Un format connu, une taille plausible, et des identifiants qui ont la forme
     * d'un identifiant serveur : un `id` venu d'un pair ne compose jamais autre chose qu'un segment d'adresse.
     */
    public val isReadable: Boolean
        get() = scheme == E2eeAttachmentCipher.SCHEME && isServerId(id) && isPlausible(size) &&
            (thumbnail == null || (isServerId(thumbnail.id) && isPlausible(thumbnail.size)))

    /** Les blobs que le message rattache sur le serveur : la pièce, puis son affiche. */
    public val blobIds: List<String> get() = listOfNotNull(id, thumbnail?.id)

    public val secret: E2eeAttachmentSecret? get() = secretOf(key, digest, size)

    override fun toString(): String = "E2eeAttachmentPointer(kind=$kind, size=$size)"

    public companion object {
        /** Le plafond de téléversement du produit (4 Gio) : une taille annoncée au-delà rend la pièce illisible. */
        public const val MAX_SIZE: Long = 4L * 1024 * 1024 * 1024

        private val SERVER_ID = Regex("[0-9a-f]{24}")

        private fun isServerId(id: String): Boolean = SERVER_ID.matches(id)

        private fun isPlausible(size: Long): Boolean = size in 0..MAX_SIZE

        /** Lecture tolérante de la LISTE : un seul pointeur hors contrat les fait toutes tomber, et le texte de repli s'affiche. */
        internal fun listOf(value: JsonElement?): List<E2eeAttachmentPointer>? {
            val array = value as? JsonArray ?: return null
            return try {
                array.map(::read).takeIf { it.isNotEmpty() }
            } catch (_: InvalidField) {
                null
            }
        }

        private fun read(value: JsonElement): E2eeAttachmentPointer {
            val fields = fieldsOf(value)
            return E2eeAttachmentPointer(
                contentType = fields.string("contentType"),
                digest = fields.base64("digest"),
                durationMs = fields.optionalSafeInteger("durationMs"),
                fileName = fields.optionalString("fileName"),
                height = fields.optionalSafeInteger("height"),
                id = fields.string("id"),
                key = fields.base64("key"),
                kind = kindOf(fields.string("kind")),
                protection = E2eeAttachmentProtection.of((value as JsonObject)["protection"]),
                scheme = fields.string("scheme"),
                size = fields.safeInteger("size"),
                thumbHash = fields.optionalString("thumbHash"),
                thumbnail = fields.optionalObject("thumbnail")?.let(::thumbnail),
                transcript = fields.optionalObject("transcript")?.let(::transcript),
                width = fields.optionalSafeInteger("width"),
            )
        }

        private fun thumbnail(fields: Fields): E2eeAttachmentThumbnail = E2eeAttachmentThumbnail(
            contentType = fields.string("contentType"),
            digest = fields.base64("digest"),
            id = fields.string("id"),
            key = fields.base64("key"),
            size = fields.safeInteger("size"),
        )

        private fun transcript(fields: Fields): E2eeAttachmentTranscript =
            E2eeAttachmentTranscript(language = fields.optionalString("language"), text = fields.string("text"))

        private fun kindOf(kind: String): E2eeAttachmentKind = when (kind) {
            "image" -> E2eeAttachmentKind.IMAGE
            "video" -> E2eeAttachmentKind.VIDEO
            "audio" -> E2eeAttachmentKind.AUDIO
            else -> E2eeAttachmentKind.FILE
        }
    }
}

/** Les clés d'un objet imbriqué du contrat, ses `null` ôtés (lus absents). */
internal fun fieldsOf(value: JsonElement): Fields =
    Fields((value as? JsonObject ?: throw InvalidField()).filterValues { it !is JsonNull })

private val BASE64 = Regex("(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?")

/** Le base64 standard avec remplissage, que `Data` écrit sous `JSONEncoder` ; toute autre forme est hors contrat. */
internal fun isStandardBase64(text: String): Boolean = text.length % 4 == 0 && BASE64.matches(text)

private fun secretOf(key: String, digest: String, size: Long): E2eeAttachmentSecret? = try {
    val decoder = java.util.Base64.getDecoder()
    E2eeAttachmentSecret(decoder.decode(key), decoder.decode(digest), size)
} catch (_: IllegalArgumentException) {
    null
}
