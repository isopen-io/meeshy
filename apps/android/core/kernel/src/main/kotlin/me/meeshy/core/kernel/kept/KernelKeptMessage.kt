package me.meeshy.core.kernel.kept

import java.util.Base64
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import me.meeshy.sdk.lang.resolveLastMessagePreview
import me.meeshy.sdk.model.sticker.ref.StickerRef

/**
 * Le corps d'un message gardé, miroir de `KernelKeptMessageBody` (`packages/shared/types/kernel-kept.ts`). Il n'existe
 * en clair que dans la mémoire de l'appareil. `role`, `messageType` et `quote.kind` sont des textes BRUTS : une valeur
 * d'une version plus récente ne rend rien illisible. Les dates sont en ISO 8601 UTC, à la milliseconde. Aucun
 * `toString` ne dit un contenu, un nom ni un identifiant.
 */
public data class KernelKeptMessage(
    val keptAt: String,
    val sentAt: String,
    val messageType: String,
    val author: KernelKeptAuthor,
    val ref: KernelKeptOrigin,
    val editedAt: String? = null,
    val text: KernelKeptText? = null,
    val pieces: List<KernelKeptPiece> = emptyList(),
    val sticker: KernelKeptSticker? = null,
    val place: KernelKeptPlace? = null,
    val poll: KernelKeptPoll? = null,
    val quote: KernelKeptQuote? = null,
    val forward: KernelKeptForward? = null,
) {
    override fun toString(): String = "KernelKeptMessage(messageType=$messageType, pieces=${pieces.size})"

    public fun toJson(): JsonObject = fields(
        "keptAt" to keptAt.json(),
        "sentAt" to sentAt.json(),
        "editedAt" to editedAt.json(),
        "messageType" to messageType.json(),
        "text" to text?.toJson(),
        "author" to author.toJson(),
        "pieces" to JsonArray(pieces.map { it.toJson() }),
        "sticker" to sticker?.toJson(),
        "place" to place?.toJson(),
        "poll" to poll?.toJson(),
        "quote" to quote?.toJson(),
        "forward" to forward?.toJson(),
        "ref" to ref.toJson(),
    )
}

public data class KernelKeptTranslation(val language: String, val text: String) {
    override fun toString(): String = "KernelKeptTranslation($language)"

    internal fun toJson(): JsonObject = fields("language" to language.json(), "text" to text.json())
}

public data class KernelKeptText(val content: String, val language: String, val translations: List<KernelKeptTranslation> = emptyList()) {
    /** Le texte dans la langue du lecteur, par la descente ordonnée du Prisme ; l'original si aucune ne convient. */
    public fun served(preferredLanguages: List<String>): String =
        resolveLastMessagePreview(content, translations.associate { it.language to it.text }, language, preferredLanguages) ?: content

    override fun toString(): String = "KernelKeptText($language)"

    internal fun toJson(): JsonObject =
        fields("content" to content.json(), "language" to language.json(), "translations" to JsonArray(translations.map { it.toJson() }))
}

/** Une légende, un texte alternatif ou une transcription, avec ses traductions. */
public data class KernelKeptCaption(val text: String, val language: String? = null, val translations: List<KernelKeptTranslation>? = null) {
    public fun served(preferredLanguages: List<String>): String =
        resolveLastMessagePreview(text, translations?.associate { it.language to it.text }, language, preferredLanguages) ?: text

    override fun toString(): String = "KernelKeptCaption($language)"

    internal fun toJson(): JsonObject =
        fields("text" to text.json(), "language" to language.json(), "translations" to translations?.let { list -> JsonArray(list.map { it.toJson() }) })
}

/** Une petite image JPEG, en base64 STANDARD (RFC 4648 § 4). */
@JvmInline
public value class KernelKeptImage internal constructor(internal val base64: String) {
    public fun bytes(): ByteArray = Base64.getDecoder().decode(base64)

    override fun toString(): String = "KernelKeptImage"

    public companion object {
        public fun of(jpeg: ByteArray): KernelKeptImage = KernelKeptImage(Base64.getEncoder().encodeToString(jpeg))
    }
}

/** L'auteur tel qu'il s'affichait ce jour-là. `userId` et `username` manquent pour un invité ou un compte supprimé. */
public data class KernelKeptAuthor(
    val displayName: String,
    val userId: String? = null,
    val username: String? = null,
    val isGuest: Boolean? = null,
    /** 96 px au plus. */
    val avatar: KernelKeptImage? = null,
) {
    override fun toString(): String = "KernelKeptAuthor"

    internal fun toJson(): JsonObject = fields(
        "displayName" to displayName.json(), "userId" to userId.json(), "username" to username.json(),
        "isGuest" to isGuest.json(), "avatar" to avatar?.base64.json(),
    )
}

/** Un fichier du message : [size] octets à partir de [offset], dans le contenu scellé de l'élément. */
public data class KernelKeptPiece(
    val role: String,
    val offset: Long,
    val size: Long,
    val mimeType: String,
    /** Rang, dans `pieces`, du vocal que cette piste traduit. */
    val of: Int? = null,
    /** Le nom d'origine, pour l'affichage et le partage : jamais un chemin sur le disque. */
    val name: String? = null,
    val language: String? = null,
    val width: Long? = null,
    val height: Long? = null,
    val durationMs: Long? = null,
    /** 256 px au plus. */
    val preview: KernelKeptImage? = null,
    val title: String? = null,
    val alt: KernelKeptCaption? = null,
    val caption: KernelKeptCaption? = null,
    val transcript: KernelKeptCaption? = null,
) {
    override fun toString(): String = "KernelKeptPiece(role=$role, mimeType=$mimeType, size=$size)"

    internal fun toJson(): JsonObject = fields(
        "role" to role.json(), "offset" to offset.json(), "size" to size.json(), "of" to of.json(),
        "mimeType" to mimeType.json(), "name" to name.json(), "language" to language.json(),
        "width" to width.json(), "height" to height.json(), "durationMs" to durationMs.json(),
        "preview" to preview?.base64.json(), "title" to title.json(),
        "alt" to alt?.toJson(), "caption" to caption?.toJson(), "transcript" to transcript?.toJson(),
    )

    public companion object {
        public const val ORIGINAL: String = "original"
        public const val TRANSLATED_AUDIO: String = "translatedAudio"
    }
}

/** `ref` absente : la référence n'était pas lisible, l'emoji ou le texte reste. */
public data class KernelKeptSticker(val ref: StickerRef? = null, val emoji: String? = null, val alt: String? = null) {
    override fun toString(): String = "KernelKeptSticker"

    internal fun toJson(): JsonObject = fields("ref" to ref?.toJson(), "emoji" to emoji.json(), "alt" to alt.json())
}

public data class KernelKeptPlace(
    val latitude: Double,
    val longitude: Double,
    val name: String? = null,
    val address: String? = null,
    val category: String? = null,
) {
    override fun toString(): String = "KernelKeptPlace"

    internal fun toJson(): JsonObject = fields(
        "latitude" to JsonPrimitive(latitude), "longitude" to JsonPrimitive(longitude),
        "name" to name.json(), "address" to address.json(), "category" to category.json(),
    )
}

/** Le sondage tel que la personne le voyait : `votes` absent, le compte lui était caché. */
public data class KernelKeptPoll(val question: String, val options: List<Option>, val closedAt: String? = null) {
    public data class Option(val text: String, val votes: Long? = null, val mine: Boolean) {
        override fun toString(): String = "Option"
    }

    override fun toString(): String = "KernelKeptPoll(options=${options.size})"

    internal fun toJson(): JsonObject = fields(
        "question" to question.json(),
        "options" to JsonArray(options.map { fields("text" to it.text.json(), "votes" to it.votes.json(), "mine" to it.mine.json()) }),
        "closedAt" to closedAt.json(),
    )
}

/** Le message, la story ou l'humeur à quoi celui-ci répondait. [withheld] : la citation n'avait pas le droit de sortir. */
public data class KernelKeptQuote(
    val kind: String,
    val author: String? = null,
    val sentAt: String? = null,
    val text: String? = null,
    val withheld: Boolean? = null,
    val emoji: String? = null,
) {
    override fun toString(): String = "KernelKeptQuote(kind=$kind)"

    internal fun toJson(): JsonObject = fields(
        "kind" to kind.json(), "author" to author.json(), "sentAt" to sentAt.json(),
        "text" to text.json(), "withheld" to withheld.json(), "emoji" to emoji.json(),
    )

    public companion object {
        public const val MESSAGE: String = "message"
        public const val STORY: String = "story"
        public const val MOOD: String = "mood"
    }
}

public data class KernelKeptForward(val author: String? = null) {
    override fun toString(): String = "KernelKeptForward"

    internal fun toJson(): JsonObject = fields("author" to author.json())
}

/** D'où vient le message. [wasE2EE] : la conversation était chiffrée de bout en bout quand il a été gardé. */
public data class KernelKeptOrigin(
    val conversationId: String,
    val messageId: String,
    val wasE2EE: Boolean,
    val conversationTitle: String? = null,
    val conversationType: String? = null,
) {
    override fun toString(): String = "KernelKeptOrigin"

    internal fun toJson(): JsonObject = fields(
        "conversationId" to conversationId.json(), "messageId" to messageId.json(),
        "conversationTitle" to conversationTitle.json(), "conversationType" to conversationType.json(), "wasE2EE" to wasE2EE.json(),
    )
}

/** Un champ absent ne s'écrit pas, plutôt que d'écrire un nul. */
private fun fields(vararg pairs: Pair<String, JsonElement?>): JsonObject =
    JsonObject(buildMap { pairs.forEach { (key, value) -> if (value != null) put(key, value) } })

private fun String?.json(): JsonElement? = this?.let { JsonPrimitive(it) }
private fun Number?.json(): JsonElement? = this?.let { JsonPrimitive(it) }
private fun Boolean?.json(): JsonElement? = this?.let { JsonPrimitive(it) }
